"use strict";

const key = "clinical-equipment-loans:v1";
const byId = new Map(equipment.map(item => [item.id, item]));
const $ = id => document.getElementById(id);
const dialog = $("dialog");
const statusLabels = { open: "借出中", overdue: "已逾期", returned: "已歸還", held: "待處理" };
const conditionLabels = { ok: "器材正常、配件齊全", missing: "配件缺件", damaged: "器材損壞", other: "其他異常" };
const empty = "—";
let records = [];
let view = "catalog";
let action;
let noticeTimer;
let healthError = false;

function escape(value) {
  return String(value ?? "").replace(/[&<>"']/g, char => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  })[char]);
}

function taipeiDate() {
  const parts = new Intl.DateTimeFormat("en", {
    timeZone: "Asia/Taipei", year: "numeric", month: "2-digit", day: "2-digit"
  }).formatToParts(new Date());
  const date = Object.fromEntries(parts.map(({ type, value }) => [type, value]));
  return [date.year, date.month, date.day].join("-");
}

function referencePhoto(item) {
  return `photos/${String(item.id).padStart(2, "0")}.jpg`;
}

function showPhoto(item) {
  $("photo-title").textContent = item.name;
  $("photo-image").alt = `${item.name}的參考照片`;
  $("photo-image").src = referencePhoto(item);
  const model = [item.brand, item.model].filter(Boolean).join(" · ");
  $("photo-caption").textContent = [model, "照片來源為《臨床技能中心教具》一覽表"].filter(Boolean).join(" ｜ ");
  $("photo-dialog").showModal();
}

function load() {
  const data = JSON.parse(localStorage.getItem(key) ?? "[]");
  if (!Array.isArray(data)) throw new Error("無法讀取借還紀錄。");
  return data;
}

function refresh() {
  try {
    records = load();
    healthError = false;
  } catch {
    healthError = true;
  }
  $("storage-note").textContent = healthError
    ? "目前無法讀取瀏覽器資料，請檢查網站儲存權限後重新整理。"
    : "此版本將借還資料保存在目前瀏覽器，可匯出紀錄備份。教具來源為《臨床技能中心教具》PDF。";
  render();
}

function loanStatus(loan, today = taipeiDate()) {
  if (loan.returned) return loan.condition !== "ok" && !loan.resolved ? "held" : "returned";
  return loan.due < today ? "overdue" : "open";
}

function stock(item, source = records) {
  const unavailable = source.filter(loan => loan.itemId === item.id &&
    (!loan.returned || (loan.condition !== "ok" && !loan.resolved)));
  const count = unavailable.reduce((sum, loan) => sum + loan.quantity, 0);
  const units = Array.from({ length: item.total }, (_, i) =>
    `CS-${String(item.id).padStart(2, "0")}-${i + 1}`);
  const occupied = new Set(unavailable.map(loan => loan.unit));
  return { available: item.total - count, units: units.filter(unit => !occupied.has(unit)) };
}

function setView(next) {
  view = next;
  $("search").value = "";
  $("search").placeholder = next === "catalog" ? "輸入教具、廠牌或型號" : "輸入教具、借用人、課程或編號";
  const filters = next === "catalog"
    ? { all: "全部狀態", ready: "可借", unavailable: "目前無可借" }
    : { all: "全部狀態", ...statusLabels };
  $("filter").innerHTML = Object.entries(filters).map(([value, label]) =>
    `<option value="${value}">${label}</option>`).join("");
  $("panel-title").textContent = next === "catalog" ? "教具清單" : "借還紀錄";
  $("panel-description").textContent = next === "catalog"
    ? "點選照片可放大查看。可借庫存先依 PDF 清單數量計算，以實際盤點為準。"
    : "查看應還日期，處理歸還與配件異常。";
  $("export").hidden = next === "catalog";
  document.querySelectorAll("[data-view]").forEach(button => {
    button.classList.toggle("active", button.dataset.view === next);
    if (button.dataset.view === next) button.setAttribute("aria-current", "page");
    else button.removeAttribute("aria-current");
  });
  render();
}

function render() {
  const today = taipeiDate();
  const active = records.filter(loan => !loan.returned);
  const stats = [
    ["教具品項", equipment.length],
    ["可借件數", equipment.reduce((sum, item) => sum + stock(item).available, 0)],
    ["借出中筆數", active.length],
    ["逾期筆數", active.filter(loan => loan.due < today).length]
  ];
  $("stats").innerHTML = stats.map(([label, number]) =>
    `<div class="stat"><span>${label}</span><strong>${number}</strong></div>`).join("");
  $("new-loan").disabled = healthError || !stats[1][1];
  $("export").disabled = healthError || !records.length;
  const search = $("search").value.trim().toLowerCase();
  const matches = (...values) => values.join(" ").toLowerCase().includes(search);
  const filter = $("filter").value;
  const isCatalog = view === "catalog";
  const columns = isCatalog
    ? ["教具", "廠牌／型號", "清單數量", "目前可借", "操作"]
    : ["教具", "借用人／用途", "借出／應還", "歸還狀態", "操作"];
  $("columns").innerHTML = `<tr>${columns.map(column => `<th scope="col">${column}</th>`).join("")}</tr>`;

  const rows = isCatalog ? equipment.flatMap(item => {
    const { available } = stock(item);
    const status = available ? "ready" : "unavailable";
    if (!matches(item.id, item.name, item.brand, item.model) || (filter !== "all" && filter !== status)) return [];
    return [`<tr>
      <td><div class="catalog-item">
        <button class="photo-thumb" type="button" data-photo="${item.id}" aria-label="放大照片：${escape(item.name)}">
          <img src="${referencePhoto(item)}" width="72" height="62" alt="" loading="lazy" decoding="async">
        </button>
        <div><div class="name">${escape(item.name)}</div><div class="subtle">清單編號 ${String(item.id).padStart(2,"0")}${item.individuallyTracked ? " · 個別編號" : ""}</div></div>
      </div></td>
      <td>${escape(item.brand || empty)}<div class="subtle">${escape(item.model || empty)}</div></td>
      <td>${item.total} ${item.measure}</td>
      <td><span class="badge ${available ? "" : "neutral"}">${available} ${item.measure}</span></td>
      <td><button data-borrow="${item.id}" ${available && !healthError ? "" : "disabled"}>借出</button></td>
    </tr>`];
  }) : [...records].reverse().flatMap(loan => {
    const item = byId.get(loan.itemId);
    const status = loanStatus(loan, today);
    if (!matches(item.name, loan.borrower, loan.purpose, loan.unit) || (filter !== "all" && filter !== status)) return [];
    const variant = ["overdue","held"].includes(status) ? "warn" : status === "returned" ? "neutral" : "";
    return [`<tr>
      <td><div class="name">${escape(item.name)}</div><div class="subtle">${loan.quantity} ${item.measure}${loan.unit ? ` · ${escape(loan.unit)}` : ""}</div></td>
      <td>${escape(loan.borrower)}<div class="subtle">${escape(loan.purpose)}</div></td>
      <td>${escape(loan.start)}<div class="subtle">應還 ${escape(loan.due)}</div></td>
      <td><span class="badge ${variant}">${statusLabels[status]}</span>
      ${loan.returned ? `<div class="subtle">${escape(loan.returned)} · ${conditionLabels[loan.condition]}</div>` : ""}</td>
      <td>${!loan.returned
        ? `<button data-return="${escape(loan.id)}" ${healthError ? "disabled" : ""}>歸還</button>`
        : `<button data-details="${escape(loan.id)}">${status === "held" ? "處理異常" : "查看"}</button>`}</td>
    </tr>`];
  });
  $("rows").innerHTML = rows.join("") || `<tr><td class="empty" colspan="5">${!isCatalog && !records.length ? "目前沒有借還紀錄" : "沒有符合條件的資料"}</td></tr>`;
  $("results").textContent = isCatalog ? `顯示 ${rows.length}／${equipment.length} 項教具` : `顯示 ${rows.length}／${records.length} 筆紀錄`;
}

function openForm(title, button, fields, nextAction) {
  action = nextAction;
  $("dialog-title").textContent = title;
  $("fields").innerHTML = fields;
  $("submit").textContent = button || "";
  $("submit").hidden = !button;
  $("cancel").textContent = button ? "取消" : "關閉";
  $("error").hidden = true;
  dialog.showModal();
}

function borrow(id) {
  const options = equipment.filter(item => stock(item).available > 0);
  if (!options.length) return;
  const today = taipeiDate();
  openForm("登記借出", "確認借出", `
    <label>教具<select name="item" id="item">
      ${options.map(item => `<option value="${item.id}" ${item.id === id ? "selected" : ""}>${escape(item.name)}</option>`).join("")}
    </select></label>
    <div id="quantity-field"></div>
    <div class="field-row">
      <label>借用人<input name="borrower" required maxlength="80" autocomplete="off"></label>
      <label>課程或用途<input name="purpose" required maxlength="140" autocomplete="off"></label>
    </div>
    <div class="field-row">
      <label>借出日期<input type="date" name="start" id="start" value="${today}" max="${today}" required></label>
      <label>應還日期<input type="date" name="due" id="due" value="${today}" min="${today}" required></label>
    </div>
    <label>隨附配件或借出備註<textarea name="outNotes" rows="2" maxlength="350" placeholder="記錄配件名稱、數量或器材狀況"></textarea></label>
  `, { type: "borrow" });
  const updateQuantity = () => {
    const item = byId.get(Number($("item").value));
    const { available, units } = stock(item);
    $("quantity-field").innerHTML = item.individuallyTracked
      ? `<label>系統編號<select name="unit" required>${units.map(unit => `<option>${unit}</option>`).join("")}</select></label>`
      : `<label>借出數量（可借 ${available} ${item.measure}）<input type="number" name="quantity" value="1" min="1" max="${available}" required></label>`;
  };
  updateQuantity();
  $("item").addEventListener("change", updateQuantity);
  $("start").addEventListener("change", () => {
    $("due").min = $("start").value;
    if ($("due").value < $("start").value) $("due").value = $("start").value;
  });
}

function loanDetails(loan) {
  const item = byId.get(loan.itemId);
  return `<div class="detail"><strong>${escape(item.name)}</strong> · ${loan.quantity} ${item.measure} ${escape(loan.unit)}
    <div>借用人 ${escape(loan.borrower)} · ${escape(loan.purpose)}</div>
    <div class="subtle">借出 ${escape(loan.start)} · 應還 ${escape(loan.due)}</div>
    <div class="subtle">借出備註 ${escape(loan.outNotes || empty)}</div></div>`;
}

function returnLoan(loan) {
  const item = byId.get(loan.itemId);
  const today = taipeiDate();
  openForm("登記歸還", "確認歸還", `
    ${loanDetails(loan)}
    <label>實際歸還日期<input type="date" name="returned" value="${today}" min="${escape(loan.start)}" max="${today}" required></label>
    <label>器材與配件檢查<select name="condition" id="condition" required>
      <option value="">請選擇檢查結果</option>
      ${Object.entries(conditionLabels).map(([value,label]) => `<option value="${value}">${label}</option>`).join("")}
    </select></label>
    ${item.accessoryHint ? `<p class="subtle">${item.accessoryHint}</p>` : ""}
    <label>歸還備註<textarea name="returnNotes" id="return-notes" rows="2" maxlength="350" placeholder="如有異常，請記錄缺少的配件或損壞情形"></textarea></label>
    <p class="subtle">異常教具會暫停借出，待處理完成後回到可借庫存。</p>
  `, { type: "return", id: loan.id });
  $("condition").addEventListener("change", () => {
    $("return-notes").required = Boolean($("condition").value && $("condition").value !== "ok");
  });
}

function showRecord(loan) {
  const canResolve = loanStatus(loan) === "held" && !healthError;
  openForm(canResolve ? "處理歸還異常" : "查看紀錄", canResolve ? "恢復可借" : "", `
    ${loanDetails(loan)}
    <div>歸還 ${escape(loan.returned)} · ${conditionLabels[loan.condition]}</div>
    <div>歸還備註 ${escape(loan.returnNotes || empty)}</div>
    ${loan.resolved ? `<div>恢復可借 ${escape(loan.resolved)} · ${escape(loan.resolveNotes)}</div>` : ""}
    ${canResolve ? '<label>處理紀錄<textarea name="resolveNotes" maxlength="350" rows="2" required placeholder="例如已補齊配件並完成檢查"></textarea></label>' : ""}
  `, { type: "resolve", id: loan.id });
}

function save(data) {
  const next = load();
  const read = field => String(data.get(field) ?? "").trim();
  const today = taipeiDate();
  if (action.type === "borrow") {
    const itemId = Number(read("item"));
    const item = byId.get(itemId);
    const { available, units } = stock(item, next);
    const unit = read("unit");
    const quantity = item.individuallyTracked ? 1 : Number(read("quantity"));
    const borrower = read("borrower");
    const purpose = read("purpose");
    const start = read("start");
    const due = read("due");
    if (!borrower || !purpose) throw new Error("請填寫借用人及課程或用途。");
    if (!start || !due || start > today || due < start) throw new Error("請確認借出與應還日期。");
    if (!Number.isInteger(quantity) || quantity < 1 || quantity > available ||
        (item.individuallyTracked && !units.includes(unit))) throw new Error("可借庫存已更新，請重新選擇教具。");
    next.push({ id: crypto.randomUUID(), itemId, unit, quantity, borrower, purpose, start, due, outNotes: read("outNotes") });
  } else {
    const loan = next.find(row => row.id === action.id);
    if (action.type === "return") {
      if (!loan || loan.returned) throw new Error("這筆借用已登記歸還。");
      const returned = read("returned");
      const condition = read("condition");
      const returnNotes = read("returnNotes");
      if (!returned || returned < loan.start || returned > today) throw new Error("請確認歸還日期。");
      if (!Object.hasOwn(conditionLabels, condition)) throw new Error("請選擇檢查結果。");
      if (condition !== "ok" && !returnNotes) throw new Error("請填寫器材或配件異常情形。");
      Object.assign(loan, { returned, condition, returnNotes });
    } else {
      if (!loan || loanStatus(loan) !== "held") throw new Error("這筆異常已處理。");
      const resolveNotes = read("resolveNotes");
      if (!resolveNotes) throw new Error("請填寫處理紀錄。");
      Object.assign(loan, { resolved: today, resolveNotes });
    }
  }
  localStorage.setItem(key, JSON.stringify(next));
}

const recordHeaders = ["教具","系統編號","數量","單位","借用人","課程或用途","借出日期","應還日期","實還日期","狀態","借出備註","檢查結果","歸還備註","恢復可借日期","處理紀錄"];

function recordRow(loan, today) {
  const item = byId.get(loan.itemId);
  return [item.name, loan.unit, loan.quantity, item.measure, loan.borrower, loan.purpose,
    loan.start, loan.due, loan.returned, statusLabels[loanStatus(loan, today)], loan.outNotes,
    conditionLabels[loan.condition], loan.returnNotes, loan.resolved, loan.resolveNotes];
}

function exportRecords() {
  const today = taipeiDate();
  const rows = records.map(loan => recordRow(loan, today));
  const quote = value => {
    let cell = String(value ?? "");
    if (/^[\s\uFEFF]*[=+@-]|^[\t\r\n]/.test(cell)) cell = "'" + cell;
    return '"' + cell.replaceAll('"', '""') + '"';
  };
  const csv = [recordHeaders, ...rows].map(row => row.map(quote).join(",")).join("\r\n");
  const url = URL.createObjectURL(new Blob(["\uFEFF", csv], { type: "text/csv;charset=utf-8" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = `教具借還紀錄-${today}.csv`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

document.querySelectorAll("[data-view]").forEach(button => button.addEventListener("click", () => setView(button.dataset.view)));
$("new-loan").addEventListener("click", () => borrow());
$("search").addEventListener("input", render);
$("filter").addEventListener("change", render);
$("export").addEventListener("click", exportRecords);
for (const id of ["close-dialog", "cancel"]) $(id).addEventListener("click", () => dialog.close());
$("close-photo").addEventListener("click", () => $("photo-dialog").close());
$("rows").addEventListener("click", event => {
  const data = event.target.closest("button")?.dataset;
  if (data?.photo) showPhoto(byId.get(Number(data.photo)));
  if (data?.borrow) borrow(Number(data.borrow));
  if (data?.return) returnLoan(records.find(loan => loan.id === data.return));
  if (data?.details) showRecord(records.find(loan => loan.id === data.details));
});
$("form").addEventListener("submit", async event => {
  event.preventDefault();
  if ($("submit").hidden || $("submit").disabled) return;
  $("submit").disabled = true;
  $("error").hidden = true;
  const data = new FormData(event.currentTarget);
  const type = action.type;
  try {
    if (navigator.locks) await navigator.locks.request(key, () => save(data));
    else save(data);
    dialog.close();
    refresh();
    sheetsSync.queue();
    if (type === "borrow") setView("loans");
    $("notice").textContent = { borrow: "已登記借出。", return: "已登記歸還。", resolve: "已恢復可借。" }[type];
    clearTimeout(noticeTimer);
    noticeTimer = setTimeout(() => { $("notice").textContent = ""; }, 4000);
  } catch (error) {
    $("error").textContent = error instanceof DOMException ? "瀏覽器無法儲存紀錄，請檢查網站儲存權限。" : error.message;
    $("error").hidden = false;
  } finally {
    $("submit").disabled = false;
  }
});
const sheetsSync = setupSheetsSync(["借用紀錄 ID", ...recordHeaders], () => {
  const today = taipeiDate();
  return load().map(loan => [loan.id, ...recordRow(loan, today)].map(value => value ?? ""));
});
window.addEventListener("storage", event => {
  if (!event.key || event.key === key) {
    refresh();
    sheetsSync.queue();
  }
});
setView("catalog");
refresh();
