"use strict";

function setupSheetsSync(headers, getRows) {
  const form = document.getElementById("sheets-form");
  const status = document.getElementById("sheets-status");
  const disconnect = document.getElementById("sheets-disconnect");
  const submit = form.querySelector('[type="submit"]');
  const spreadsheet = form.elements.namedItem("spreadsheet");
  const clientId = form.elements.namedItem("clientId");
  const settingsKey = "clinical-equipment-sheets:v1";
  const tab = "借還紀錄";
  const api = "https://sheets.googleapis.com/v4/spreadsheets";
  const scope = "https://www.googleapis.com/auth/drive.file";
  let connection;
  let pending = false;
  let syncing = false;
  let retryTimer;

  try {
    const settings = JSON.parse(localStorage.getItem(settingsKey) ?? "{}");
    spreadsheet.value = settings.url ?? "";
    clientId.value = settings.clientId ?? "";
  } catch {
    // Sync can still run for this page when browser settings are unavailable.
  }

  async function request(token, path = "", method = "GET", body) {
    const response = await fetch(`${api}${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${token}`,
        ...(body ? { "Content-Type": "application/json" } : {})
      },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(30000)
    });
    if (!response.ok) {
      const messages = {
        401: "Google 授權已到期，請重新連線。",
        403: "請確認 Google Sheets API 已啟用，且目前帳號可編輯這份試算表。",
        404: "找不到可同步的試算表。請使用此系統建立的試算表與原授權帳號。",
        429: "Google 試算表暫時限制請求，請稍後重試。"
      };
      throw Object.assign(new Error(messages[response.status] ?? `Google 試算表要求失敗（${response.status}）。`), {
        status: response.status
      });
    }
    return response.json();
  }

  async function ensureTab({ token, id }) {
    const path = `/${id}`;
    let sheet = await request(token, `${path}?fields=sheets(properties(title))`);
    const hasTab = () => sheet.sheets?.some(entry => entry.properties.title === tab);
    if (hasTab()) return;
    try {
      await request(token, `${path}:batchUpdate`, "POST", {
        requests: [{ addSheet: { properties: { title: tab, gridProperties: { frozenRowCount: 1 } } } }]
      });
    } catch (error) {
      if (error.status !== 400) throw error;
      sheet = await request(token, `${path}?fields=sheets(properties(title))`);
      if (!hasTab()) throw error;
    }
  }

  async function writeRows(current) {
    const rows = getRows();
    const { token, id } = current;
    const path = `/${id}/values`;
    const range = encodeURIComponent(`'${tab}'!A:P`);
    const { values = [] } = await request(token, `${path}/${range}?valueRenderOption=UNFORMATTED_VALUE`);
    if (values.length && (!values[0] || headers.some((heading, i) => values[0][i] !== heading))) {
      throw new Error(`「${tab}」工作表已有其他欄位。請選擇新試算表，或先將同名分頁改名。`);
    }

    const saved = new Map(values.slice(1).map((cells, i) => [cells[0], { cells, index: i + 2 }]));
    const updates = [];
    const additions = [];
    if (!values.length) updates.push({ range: `'${tab}'!A1:P1`, values: [headers] });
    for (const row of rows) {
      if (!row[0]) throw new Error("有借用紀錄缺少 ID，請先匯出備份並檢查資料。");
      const previous = saved.get(row[0]);
      if (!previous) additions.push(row);
      else if (row.some((cell, i) => cell !== (previous.cells[i] ?? ""))) {
        updates.push({ range: `'${tab}'!A${previous.index}:P${previous.index}`, values: [row] });
      }
    }
    if (updates.length) await request(token, `${path}:batchUpdate`, "POST", { valueInputOption: "RAW", data: updates });
    if (additions.length) {
      await request(token, `${path}/${range}:append?valueInputOption=RAW&insertDataOption=INSERT_ROWS`, "POST", { values: additions });
    }
    return rows.length;
  }

  function forgetConnection(message) {
    clearTimeout(retryTimer);
    connection = undefined;
    submit.textContent = "連線並同步";
    disconnect.hidden = true;
    spreadsheet.disabled = clientId.disabled = false;
    status.textContent = message;
  }

  async function queue() {
    pending = true;
    if (!connection || syncing) return;
    clearTimeout(retryTimer);
    syncing = true;
    disconnect.disabled = submit.disabled = true;
    try {
      while (pending) {
        pending = false;
        if (Date.now() >= connection.expiresAt) {
          forgetConnection("Google 授權已到期，待同步紀錄已保存在此瀏覽器。請重新連線。");
          return;
        }
        status.textContent = "正在同步借還紀錄…";
        const sync = async () => {
          if (!connection.tabReady) {
            await ensureTab(connection);
            connection.tabReady = true;
          }
          return writeRows(connection);
        };
        const lock = `${settingsKey}:${connection.id}`;
        const count = navigator.locks ? await navigator.locks.request(lock, sync) : await sync();
        const link = document.createElement("a");
        link.href = `https://docs.google.com/spreadsheets/d/${connection.id}/edit`;
        link.target = "_blank";
        link.rel = "noopener";
        link.textContent = "開啟試算表";
        status.replaceChildren(`已確認 ${count} 筆借還紀錄。`, link);
      }
    } catch (error) {
      pending = true;
      if (error.status === 401) forgetConnection(error.message);
      else {
        if (error.status === 400) connection.tabReady = false;
        const reason = error instanceof TypeError || error instanceof DOMException ? "網路連線失敗。" : error.message;
        status.textContent = `同步失敗。${reason} 借還紀錄已保存在此瀏覽器。`;
        if (error instanceof TypeError || error instanceof DOMException || error.status === 429 || error.status >= 500) {
          retryTimer = setTimeout(queue, 60000);
        }
      }
    } finally {
      syncing = false;
      disconnect.disabled = submit.disabled = false;
    }
  }

  form.addEventListener("submit", event => {
    event.preventDefault();
    if (connection) {
      queue();
      return;
    }
    const url = spreadsheet.value.trim();
    const id = /^https:\/\/docs\.google\.com\/spreadsheets\/d\/([\w-]+)(?:[/?#]|$)/.exec(url)?.[1];
    const oauthId = clientId.value.trim();
    if ((url && !id) || !/^[\w-]+\.apps\.googleusercontent\.com$/.test(oauthId)) {
      status.textContent = "請確認試算表連結與 Google OAuth 用戶端 ID。";
      return;
    }
    const oauth = window.google?.accounts?.oauth2;
    if (!oauth) {
      status.textContent = "Google 登入元件尚未載入，請確認網路連線後重試。";
      return;
    }
    const fail = message => {
      submit.disabled = false;
      status.textContent = message;
    };
    submit.disabled = true;
    status.textContent = "等待 Google 授權…";
    try {
      oauth.initTokenClient({
        client_id: oauthId,
        scope,
        include_granted_scopes: false,
        error_callback: () => fail("Google 授權視窗未完成，請重新連線。"),
        callback: async response => {
          if (!response.access_token || !oauth.hasGrantedAllScopes(response, scope)) {
            fail("請授權編輯 Google 試算表後重新連線。");
            return;
          }
          const token = response.access_token;
          const expiresAt = Date.now() + Number(response.expires_in) * 1000;
          try {
            const sheet = id ? null : await request(token, "", "POST", {
              properties: { title: "教具借還紀錄", locale: "zh_TW", timeZone: "Asia/Taipei" },
              sheets: [{ properties: { title: tab, gridProperties: { frozenRowCount: 1 } } }]
            });
            connection = { id: id ?? sheet.spreadsheetId, token, expiresAt, tabReady: Boolean(sheet) };
            spreadsheet.value = `https://docs.google.com/spreadsheets/d/${connection.id}/edit`;
            try {
              localStorage.setItem(settingsKey, JSON.stringify({ url: spreadsheet.value, clientId: oauthId }));
            } catch {
              // Keep the active connection when settings cannot be persisted.
            }
            clientId.disabled = spreadsheet.disabled = true;
            submit.textContent = "立即同步";
            disconnect.hidden = false;
            await queue();
          } catch (error) {
            fail(error.message);
          }
        }
      }).requestAccessToken({ prompt: "" });
    } catch {
      fail("無法開啟 Google 授權視窗，請檢查 OAuth 設定後重試。");
    }
  });

  disconnect.addEventListener("click", () => forgetConnection("已中斷連線。下次連線會補傳此瀏覽器的借還紀錄。"));
  window.addEventListener("online", () => { if (pending) queue(); });
  return { queue };
}
