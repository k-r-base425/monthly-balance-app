import {
  APP_NAME,
  EXPENSE_CATEGORIES,
  SALES_FIELDS,
} from "./src/config.js";
import {
  addOrUpdateRecord,
  amount,
  createInitialState,
  createRecord,
  currentMonthString,
  fixedCostBreakdown,
  formatYen,
  localDateString,
  mergeRecords,
  monthFromDate,
  monthlySummary,
  normalizeState,
  purgeExpiredTrash,
  recordsForMonth,
  restoreRecord,
  saleTotal,
  softDeleteRecord,
  spotSavingForMonth,
  trashRecords,
} from "./src/model.js";
import {
  classificationForDiningChoice,
  classifyExpense,
  diningChoiceForClassification,
  hasDiningKeyword,
  isDiningClassification,
  isLegacyDiningClassification,
  normalizeDescription,
} from "./src/classifier.js";
import {
  canSaveDiningKeywordExpense,
  shouldLearnExpenseClassification,
} from "./src/expense-form.js";
import { csvToRecords, recordsToCsv } from "./src/csv.js";
import { remainingAutoLockMs, shouldAutoLock } from "./src/activity.js";
import {
  createVault,
  isValidPin,
  saveVault,
  unlockVault,
  vaultExists,
} from "./src/vault.js";

// このファイルは画面操作だけを担当します。実際の暗号化・CSV検証・集計はsrc/に分けています。
const authView = document.querySelector("#auth-view");
const appView = document.querySelector("#app-view");
const mainContent = document.querySelector("#main-content");
const toast = document.querySelector("#toast");
const fixedDialog = document.querySelector("#fixed-dialog");
const fixedForm = document.querySelector("#fixed-form");
const csvFileInput = document.querySelector("#csv-file-input");

let state = null;
let vaultKey = null;
let selectedMonth = currentMonthString();
let activeView = "home";
let historyFilter = "all";
let editingRecordId = "";
let autoLockTimer = null;
let lastActivityAt = 0;
let saveQueue = Promise.resolve();
let locking = false;
let toastTimer = null;

function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function attr(value) {
  return escapeHtml(value);
}

function monthLabel(month) {
  const [year, numericMonth] = String(month).split("-");
  return `${year}年${Number(numericMonth)}月`;
}

function shiftMonth(month, offset) {
  const [year, numericMonth] = month.split("-").map(Number);
  const date = new Date(year, numericMonth - 1 + offset, 1, 12);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`;
}

function dateForSelectedMonth() {
  const today = localDateString();
  return monthFromDate(today) === selectedMonth ? today : `${selectedMonth}-01`;
}

function numberInputValue(value) {
  const numeric = amount(value);
  return numeric ? String(numeric) : "";
}

function showToast(message) {
  window.clearTimeout(toastTimer);
  toast.textContent = message;
  toast.hidden = false;
  toastTimer = window.setTimeout(() => { toast.hidden = true; }, 4400);
}

function monthSwitcher() {
  return `
    <div class="month-switcher" aria-label="表示月">
      <button type="button" data-month-shift="-1" aria-label="前月">‹</button>
      <strong>${escapeHtml(monthLabel(selectedMonth))}</strong>
      <button type="button" data-month-shift="1" aria-label="翌月">›</button>
    </div>`;
}

function renderAuth(error = "") {
  authView.hidden = false;
  appView.hidden = true;
  const errorMarkup = error ? `<p class="auth-error">${escapeHtml(error)}</p>` : "<p class=\"auth-error\"></p>";
  // PINはvalue属性へ戻さず、画面をロックした時にフォームごと消します。
  authView.innerHTML = `
    <section class="auth-card">
      <div class="brand-mark" aria-hidden="true">¥</div>
      <h1>${APP_NAME}</h1>
      <p>データはこの端末内で暗号化して保存します。GitHub Pagesへ入力内容は送信しません。</p>
      <form id="auth-form" novalidate>
        <div class="pin-grid">
          <label>暗証番号（数字4桁）
            <input id="pin" name="pin" type="password" inputmode="numeric" autocomplete="new-password" pattern="[0-9]{4}" maxlength="4" required />
          </label>
          ${window.__monthlyVaultExists ? `<label>もう一度入力
            <input id="pin-confirm" name="pinConfirm" type="password" inputmode="numeric" autocomplete="new-password" pattern="[0-9]{4}" maxlength="4" required />
          </label>` : ""}
        </div>
        ${errorMarkup}
        <button class="button primary" type="submit">${window.__monthlyVaultExists ? "暗証番号を設定して開始" : "解除する"}</button>
      </form>
    </section>`;
  const form = authView.querySelector("#auth-form");
  const firstPin = authView.querySelector("#pin");
  firstPin?.focus();
  form?.addEventListener("submit", handleAuthSubmit);
}

async function showAuth(error = "") {
  try {
    // true は「未作成」。createVaultは既存データを上書きしない二重の安全弁があります。
    window.__monthlyVaultExists = !(await vaultExists());
    renderAuth(error);
  } catch {
    renderAuth("このブラウザでは端末内暗号化ストレージを利用できません。");
  }
}

async function handleAuthSubmit(event) {
  event.preventDefault();
  const form = event.currentTarget;
  const pin = form.elements.pin.value;
  const confirmation = form.elements.pinConfirm?.value ?? "";
  if (!isValidPin(pin)) {
    renderAuth("暗証番号は数字4桁で入力してください。");
    return;
  }
  if (window.__monthlyVaultExists && pin !== confirmation) {
    renderAuth("2つの暗証番号が一致しません。");
    return;
  }

  const submit = form.querySelector("button[type=submit]");
  submit.disabled = true;
  try {
    if (window.__monthlyVaultExists) {
      const initialState = createInitialState(selectedMonth);
      const created = await createVault(pin, initialState);
      vaultKey = created.key;
      state = created.state;
      showToast("暗号化して端末内に保存しました。");
    } else {
      const unlocked = await unlockVault(pin);
      vaultKey = unlocked.key;
      const normalized = normalizeState(unlocked.state);
      const purged = purgeExpiredTrash(normalized);
      state = purged;
      if (purged !== normalized) await persistState();
      showToast("解除しました。");
    }
    authView.textContent = ""; // PIN入力値をDOMから除去します。
    authView.hidden = true;
    appView.hidden = false;
    activeView = "home";
    historyFilter = "all";
    resetAutoLock();
    renderApp();
  } catch (error) {
    vaultKey = null;
    state = null;
    renderAuth(error.message || "解除できませんでした。");
  }
}

function resetAutoLock() {
  if (!vaultKey || locking) return;
  lastActivityAt = Date.now();
  scheduleAutoLock();
}

function scheduleAutoLock() {
  if (!vaultKey || locking) return;
  window.clearTimeout(autoLockTimer);
  autoLockTimer = window.setTimeout(() => {
    lockIfInactive();
  }, remainingAutoLockMs(lastActivityAt));
}

function lockIfInactive() {
  if (!vaultKey || locking) return;
  if (shouldAutoLock(lastActivityAt)) {
    lockApp("10分間操作がなかったためロックしました。");
  } else {
    // OS時刻の調整などで予定時刻より早く呼ばれた時も、残り時間で再予約します。
    scheduleAutoLock();
  }
}

async function lockApp(message = "ロックしました。") {
  if (locking || !vaultKey) return;
  locking = true;
  window.clearTimeout(autoLockTimer);
  try {
    // 保存待ちがある時は先に終えてから鍵を手放します。
    await saveQueue;
  } catch {
    // 保存失敗時もロックを優先し、平文を画面に残しません。
  }
  try { fixedDialog.close(); } catch { /* 開いていないdialogは何もしません。 */ }
  for (const section of mainContent.querySelectorAll(".app-view")) section.textContent = "";
  state = null;
  vaultKey = null;
  lastActivityAt = 0;
  editingRecordId = "";
  historyFilter = "all";
  appView.hidden = true;
  locking = false;
  await showAuth(message);
}

function persistState() {
  if (!vaultKey || !state) return Promise.reject(new Error("ロック中のため保存できません。"));
  // スナップショットを順番に保存し、素早い連続操作で古い状態が後から上書きされるのを防ぎます。
  const snapshot = structuredClone(state);
  const keyForSave = vaultKey;
  saveQueue = saveQueue.catch(() => undefined).then(() => saveVault(keyForSave, snapshot));
  return saveQueue;
}

async function commitState(nextState, message = "保存しました。") {
  if (!state || !vaultKey || locking) throw new Error("ロック中のため操作できません。");
  state = purgeExpiredTrash(nextState);
  await persistState();
  renderApp();
  showToast(message);
}

function setActiveView(view, options = {}) {
  activeView = view;
  if (options.historyFilter !== undefined) historyFilter = options.historyFilter;
  if (options.editingRecordId !== undefined) editingRecordId = options.editingRecordId;
  renderApp();
  window.scrollTo({ top: 0, behavior: "instant" });
}

function renderApp() {
  if (!state || !vaultKey) return;
  const renderers = {
    home: renderHome,
    sales: renderSales,
    expense: renderExpense,
    history: renderHistory,
    settings: renderSettings,
  };
  const target = document.querySelector(`#view-${activeView}`);
  for (const view of document.querySelectorAll(".app-view")) view.hidden = view !== target;
  target.innerHTML = renderers[activeView]();
  for (const button of document.querySelectorAll("[data-nav]")) {
    button.classList.toggle("is-active", button.dataset.nav === activeView);
  }
}

function summaryCard(label, value, kind, detail) {
  return `<button type="button" class="summary-card ${kind}" data-detail="${attr(detail)}">
    <small>${escapeHtml(label)}</small><strong>${formatYen(value)}</strong>
  </button>`;
}

function renderHome() {
  const summary = monthlySummary(state, selectedMonth);
  const balanceClass = summary.afterSpotSaving < 0 ? "negative" : "positive";
  return `
    <div class="view-heading"><div><h2>ホーム</h2><p>入金申請日を基準に、${escapeHtml(monthLabel(selectedMonth))}を見ます。</p></div>${monthSwitcher()}</div>
    <div class="summary-grid">
      ${summaryCard("売上", summary.salesTotal, "sales", "sales")}
      ${summaryCard("協業者報酬", summary.rewardTotal, "reward", "reward")}
      ${summaryCard("固定費", summary.fixedCosts, "fixed", "fixed")}
      ${summaryCard("変動費", summary.variableExpenses, "variable", "variable")}
      ${summaryCard("生活費", summary.livingExpenses, "living", "living")}
    </div>
    <div class="content-grid">
      <section class="panel">
        <h3>今月のまとめ</h3>
        <p class="panel-subtitle">車の税金・車検積立は固定費と分け、スポット積立は積立前残額を見てから決めます。</p>
        <div class="money-stack">
          <button type="button" class="money-row as-button" data-detail="fixed-saving"><span>固定積立</span><strong>${formatYen(summary.fixedSaving)}</strong></button>
          <div class="money-row"><span>積立前残額</span><strong>${formatYen(summary.beforeSpotSaving)}</strong></div>
          <form class="inline-saving" data-form="spot-saving">
            <label class="field"><span class="field-label">スポット積立</span><span class="yen-input"><span>¥</span><input name="amount" inputmode="numeric" autocomplete="off" value="${numberInputValue(summary.spotSaving)}" aria-label="スポット積立額" /></span></label>
            <button class="button secondary small" type="submit">保存</button>
          </form>
          <div class="money-row total"><span>積立後手元残額</span><strong class="${balanceClass}">${formatYen(summary.afterSpotSaving)}</strong></div>
        </div>
      </section>
      <section class="panel">
        <h3>すぐ入力</h3>
        <p class="panel-subtitle">スマホでもPCでも、同じ画面から追加・編集できます。</p>
        <div class="quick-actions">
          <button type="button" class="quick-action" data-nav="sales"><span>＋</span><span><strong>週次売上</strong><small>売上5項目と報酬</small></span></button>
          <button type="button" class="quick-action" data-nav="expense"><span>−</span><span><strong>支出</strong><small>支払先・内容を1つに入力</small></span></button>
        </div>
      </section>
    </div>`;
}

function renderSales() {
  const record = editingRecordId ? state.records.find((item) => item.id === editingRecordId && item.type === "sale" && !item.deletedAt) : null;
  const date = record?.date || dateForSelectedMonth();
  const values = record || {};
  const salesInputs = SALES_FIELDS.map((field) => `
    <label class="field"><span>${escapeHtml(field.label)}</span><span class="yen-input"><span>¥</span>
      <input name="${attr(field.key)}" inputmode="numeric" autocomplete="off" value="${numberInputValue(values[field.key])}" />
    </span></label>`).join("");
  return `
    <div class="view-heading"><div><h2>${record ? "売上を編集" : "週次売上"}</h2><p>実入金申請額だけを入力します。販売手数料・送料・梱包費は別計上しません。</p></div>${monthSwitcher()}</div>
    <form class="panel form-panel" data-form="sale">
      <input type="hidden" name="recordId" value="${attr(record?.id || "")}" />
      <section class="form-section"><h3>入金申請日</h3><div class="form-grid one"><label class="field"><span>日付</span><input type="date" name="date" value="${attr(date)}" required /></label></div></section>
      <section class="form-section"><h3>売上（空欄は¥0）</h3><div class="form-grid">${salesInputs}</div></section>
      <section class="form-section"><h3>協業者報酬（1人分）</h3><div class="form-grid one"><label class="field"><span>実支払額</span><span class="yen-input"><span>¥</span><input name="collaboratorReward" inputmode="numeric" autocomplete="off" value="${numberInputValue(values.collaboratorReward)}" /></span></label><p class="field-note">支払日・未払い管理は持たず、この週に実際に支払った額だけを入力します。</p></div></section>
      <div class="form-total"><span>この週の売上合計</span><strong data-sale-total>${formatYen(record ? saleTotal(record) : 0)}</strong></div>
      <div class="form-actions">${record ? '<button type="button" class="button secondary" data-action="cancel-edit">編集をやめる</button>' : ""}<button class="button primary" type="submit">${record ? "更新して保存" : "追加して保存"}</button></div>
    </form>`;
}

function categoryOptions(category, selected) {
  // 旧「会食・外食」は新規候補に出しません。既存明細を編集する時だけ、
  // 保存済みの値を保てる選択済みoptionを先頭に追加します。
  const legacyOption = isLegacyDiningClassification(category, selected)
    ? `<option value="${attr(`${category}|${selected}`)}" selected>生活費 / 外食（自費）</option>`
    : "";
  const regularOptions = Object.entries(EXPENSE_CATEGORIES).map(([group, subcategories]) => `
    <optgroup label="${attr(group)}">${subcategories.map((subcategory) => `<option value="${attr(`${group}|${subcategory}`)}"${group === category && subcategory === selected ? " selected" : ""}>${escapeHtml(`${group} / ${subcategory}`)}</option>`).join("")}</optgroup>`).join("");
  return `${legacyOption}${regularOptions}`;
}

function classificationLabel(category, subcategory) {
  // 旧分類は保存値を変えず、画面上だけ自費の外食として分かりやすく示します。
  if (isLegacyDiningClassification(category, subcategory)) return "生活費 / 外食（自費）";
  return `${category} / ${subcategory}`;
}

function diningButtonsMarkup(selectedChoice) {
  const choices = [
    ["personal", "自費の外食", "生活費として記録"],
    ["business", "経費の外食", "変動費として記録"],
  ];
  return `<div class="dining-choice-grid" role="group" aria-label="外食の分類を選択">
    ${choices.map(([choice, label, note]) => {
    const pressed = selectedChoice === choice;
    return `<button type="button" class="dining-choice${pressed ? " is-selected" : ""}" data-dining-choice="${choice}" aria-pressed="${pressed}"><strong>${label}</strong><small>${note}</small></button>`;
  }).join("")}
  </div>`;
}

function classificationNote(classification, selectedDiningChoice, record) {
  if (selectedDiningChoice) {
    return "外食の分類を選択中です。支払先・内容を編集しても、この選択は変わりません。";
  }
  if (record && isLegacyDiningClassification(record.category, record.subcategory)) {
    return "既存の外食明細です。専用ボタンを押さない限り、保存済みの旧分類は変更しません。";
  }
  if (classification.source === "manual-required") {
    return "ランチ・カフェ・会食などは、自費か経費かを上の外食ボタンで選んでください。";
  }
  return `自動分類：${classificationLabel(classification.category, classification.subcategory)}（${classification.source}）`;
}

function renderExpense() {
  const record = editingRecordId ? state.records.find((item) => item.id === editingRecordId && item.type === "expense" && !item.deletedAt) : null;
  const initialDescription = record?.payeeContent || record?.description || "";
  const initialClassification = record
    ? { category: record.category, subcategory: record.subcategory, source: "saved" }
    : classifyExpense(initialDescription, state.records);
  const selectedDiningChoice = diningChoiceForClassification(record?.category, record?.subcategory);
  // 既存の通常分類は、過去に保存済みの利用者判断として編集開始時から保ちます。
  // "existing" は保存許可用であり、新しい学習ルールを作る明示操作（"true"）とは分けます。
  const regularClassificationState = record
    && !isDiningClassification(record.category, record.subcategory)
    && record.category !== "未分類"
    ? "existing"
    : "false";
  // 専用ボタンが選ばれている時、通常プルダウンは未分類を表示します。
  // 保存時は専用ボタンを優先するので、外食分類がプルダウンへ混ざりません。
  const regularClassification = selectedDiningChoice
    ? { category: "未分類", subcategory: "未分類" }
    : initialClassification;
  return `
    <div class="view-heading"><div><h2>${record ? "支出を編集" : "支出"}</h2><p>「支払先・内容」は1つにまとめて入力します。例：Amazon 洗剤</p></div>${monthSwitcher()}</div>
    <form class="panel form-panel" data-form="expense">
      <input type="hidden" name="recordId" value="${attr(record?.id || "")}" />
      <input type="hidden" name="autoCategory" value="${attr(initialClassification.category || "未分類")}" />
      <input type="hidden" name="autoSubcategory" value="${attr(initialClassification.subcategory || "未分類")}" />
      <input type="hidden" name="autoClassificationSource" value="${attr(initialClassification.source || "unknown")}" />
      <input type="hidden" name="diningChoice" value="${attr(selectedDiningChoice)}" />
      <input type="hidden" name="manualRegularClassification" value="${regularClassificationState}" />
      <section class="form-section"><h3>支出内容</h3><div class="form-grid">
        <label class="field full"><span>支払先・内容</span><input name="payeeContent" value="${attr(initialDescription)}" autocomplete="off" placeholder="例：Amazon 洗剤" required /></label>
        <label class="field"><span>金額</span><span class="yen-input"><span>¥</span><input name="amount" inputmode="numeric" autocomplete="off" value="${numberInputValue(record?.amount)}" required /></span></label>
        <label class="field"><span>日付</span><input type="date" name="date" value="${attr(record?.date || dateForSelectedMonth())}" required /></label>
        <div class="field full dining-field"><span>外食なら必ず選択</span>${diningButtonsMarkup(selectedDiningChoice)}<small class="field-note">もう一度押すと選択を解除できます。外食は毎回、内容に合わせて選びます。</small></div>
        <label class="field full"><span>通常の分類（外食以外・必要なら修正）</span><select name="classification">${categoryOptions(regularClassification.category, regularClassification.subcategory)}</select></label>
      </div><div class="suggestion ${initialClassification.confidence === "low" || initialClassification.source === "manual-required" ? "low" : ""}" data-classification-note>${escapeHtml(classificationNote(initialClassification, selectedDiningChoice, record))}</div></section>
      <div class="form-actions">${record ? '<button type="button" class="button secondary" data-action="cancel-edit">編集をやめる</button>' : ""}<button class="button primary" type="submit">${record ? "更新して保存" : "追加して保存"}</button></div>
    </form>`;
}

function detailForRecord(record) {
  if (record.type === "sale") {
    const rows = SALES_FIELDS.map((field) => `<div><span>${escapeHtml(field.label)}</span><strong>${formatYen(record[field.key])}</strong></div>`).join("");
    return `${rows}<div><span>協業者報酬</span><strong>${formatYen(record.collaboratorReward)}</strong></div>`;
  }
  if (record.type === "expense") return `<div><span>分類</span><strong>${escapeHtml(classificationLabel(record.category, record.subcategory))}</strong></div><div><span>管理ID</span><strong>${escapeHtml(record.id)}</strong></div>`;
  return `<div><span>管理ID</span><strong>${escapeHtml(record.id)}</strong></div>`;
}

function renderRecordCard(record, { trash = false } = {}) {
  const isSale = record.type === "sale";
  const title = isSale ? "週次売上" : (record.payeeContent || record.description || (record.type === "spot_saving" ? "スポット積立" : record.type));
  const value = isSale ? saleTotal(record) : amount(record.amount);
  const date = record.date || record.month || "日付なし";
  const actions = trash
    ? `<button class="button secondary small" type="button" data-action="restore" data-record-id="${attr(record.id)}">復元</button>`
    : `${["sale", "expense"].includes(record.type) ? `<button class="button secondary small" type="button" data-action="edit" data-record-id="${attr(record.id)}">編集</button>` : ""}<button class="button danger small" type="button" data-action="delete" data-record-id="${attr(record.id)}">ゴミ箱へ</button>`;
  return `<article class="record-card"><div class="record-main"><div><h4>${escapeHtml(title)}</h4><p>${escapeHtml(date)}${record.type === "expense" ? ` ・ ${escapeHtml(classificationLabel(record.category, record.subcategory))}` : ""}</p></div><strong>${formatYen(value)}</strong></div><div class="record-actions">${actions}</div><details class="record-details"><summary>明細を見る</summary><div class="detail-grid">${detailForRecord(record)}</div></details></article>`;
}

function historyRecords() {
  const records = state.records.filter((record) => {
    if (record.deletedAt || record.purged) return false;
    const month = record.month || monthFromDate(record.date);
    if (month !== selectedMonth) return false;
    if (historyFilter === "sales" || historyFilter === "reward") return record.type === "sale";
    if (historyFilter === "variable") return record.type === "expense" && record.category !== "生活費";
    if (historyFilter === "living") return record.type === "expense" && record.category === "生活費";
    if (historyFilter === "spot-saving") return record.type === "spot_saving";
    // 固定費・固定積立は取引明細ではなく、下の専用内訳だけを表示します。
    if (["fixed", "fixed-saving"].includes(historyFilter)) return false;
    return ["sale", "expense", "spot_saving"].includes(record.type);
  });
  return records.sort((a, b) => `${b.date || b.month}-${b.updatedAt}`.localeCompare(`${a.date || a.month}-${a.updatedAt}`));
}

function fixedDetailsMarkup() {
  const breakdown = fixedCostBreakdown(state, selectedMonth);
  return `<section class="panel"><div class="section-heading"><h3>固定費の内訳</h3><button class="button secondary small" type="button" data-detail="all">すべて表示</button></div><p class="panel-subtitle">東邦ガスは選択月だけ実額にできます。通常の固定費変更は選択月以降に反映されます。</p><div class="fixed-list">${breakdown.map((item) => `<div class="fixed-row"><span>${escapeHtml(item.label)}${item.valueType === "estimate" ? ' <em class="badge estimate">目安</em>' : ""}</span><strong>${formatYen(item.amount)}</strong><button type="button" class="button secondary small" data-open-fixed="${attr(item.itemKey)}">変更</button></div>`).join("")}</div></section>`;
}

function fixedSavingDetailsMarkup() {
  const fixedSaving = monthlySummary(state, selectedMonth).fixedSaving;
  return `<section class="panel"><div class="section-heading"><h3>固定積立の内訳</h3><button class="button secondary small" type="button" data-detail="all">すべて表示</button></div><p class="panel-subtitle">固定費には含めず、車の税金・車検用として毎月積み立てます。</p><div class="fixed-list"><div class="fixed-row"><span>車 税金・車検 積立</span><strong>${formatYen(fixedSaving)}</strong></div></div></section>`;
}

function renderHistory() {
  const filterLabels = { all: "すべて", sales: "売上", reward: "協業者報酬", fixed: "固定費", variable: "変動費", living: "生活費", "fixed-saving": "固定積立", "spot-saving": "スポット積立" };
  const records = historyRecords();
  const trash = trashRecords(state);
  const fixedDetail = historyFilter === "fixed"
    ? fixedDetailsMarkup()
    : (historyFilter === "fixed-saving" ? fixedSavingDetailsMarkup() : "");
  const transactionSection = fixedDetail ? "" : `<section class="panel"><div class="section-heading"><h3>明細</h3>${historyFilter !== "all" ? '<button class="button secondary small" type="button" data-detail="all">すべて表示</button>' : ""}</div>
      <div class="record-list">${records.length ? records.map((record) => renderRecordCard(record)).join("") : '<div class="empty-state">この条件の明細はまだありません。</div>'}</div>
    </section>`;
  return `
    <div class="view-heading"><div><h2>履歴・明細</h2><p>${escapeHtml(monthLabel(selectedMonth))}・${escapeHtml(filterLabels[historyFilter] || "すべて")}</p></div>${monthSwitcher()}</div>
    ${fixedDetail}
    ${transactionSection}
    <section class="panel"><div class="section-heading"><h3>ゴミ箱</h3><span class="badge">30日間復元可</span></div><p class="panel-subtitle">30日後は内容を消し、同期しても復活しない永久墓標だけを残します。</p><div class="record-list">${trash.length ? trash.map((record) => renderRecordCard(record, { trash: true })).join("") : '<div class="empty-state">ゴミ箱は空です。</div>'}</div></section>`;
}

function renderSettings() {
  const breakdown = fixedCostBreakdown(state, selectedMonth);
  const gas = breakdown.find((item) => item.itemKey === "toho-gas");
  const gasOverride = state.records.find((record) => record.type === "fixed_override" && record.itemKey === "toho-gas" && record.month === selectedMonth && !record.deletedAt && !record.purged);
  const dataInfo = `明細 ${state.records.length}件（削除済み・永久墓標を含む）`;
  return `
    <div class="view-heading"><div><h2>設定・共有</h2><p>固定費の開始月と、当月だけの東邦ガス実額を分けて管理します。</p></div>${monthSwitcher()}</div>
    <div class="settings-grid">
      <section class="panel"><h3>通常の固定費</h3><p class="panel-subtitle">変更すると、${escapeHtml(monthLabel(selectedMonth))}以降だけに反映します。過去月は変わりません。</p><div class="fixed-list">${breakdown.filter((item) => item.itemKey !== "toho-gas").map((item) => `<div class="fixed-row"><span>${escapeHtml(item.label)}</span><strong>${formatYen(item.amount)}</strong><button type="button" class="button secondary small" data-open-fixed="${attr(item.itemKey)}">変更</button></div>`).join("")}</div></section>
      <section class="panel"><h3>東邦ガス（選択月だけ）</h3><p class="panel-subtitle">初期値は昨年度平均の目安です。請求額が分かった月だけ実額へ変更します。</p><div class="money-row"><span>${gasOverride ? "この月の実額" : "現在の目安"}</span><strong>${formatYen(gas?.amount)}</strong></div><div class="form-actions"><button type="button" class="button primary" data-open-fixed="toho-gas">${gasOverride ? "当月実額を修正" : "当月実額を入力"}</button>${gasOverride ? '<button type="button" class="button secondary" data-action="clear-gas">目安に戻す</button>' : ""}</div></section>
      <section class="panel"><h3>固定積立</h3><p class="panel-subtitle">車 税金・車検の固定積立です。固定費には含めません。</p><div class="money-row total"><span>毎月</span><strong>${formatYen(monthlySummary(state, selectedMonth).fixedSaving)}</strong></div></section>
      <section class="panel"><h3>CSVで端末間共有</h3><p class="data-note">${escapeHtml(dataInfo)}。CSVは全データを1つのファイルに出力します。取込前に追加・更新件数を確認し、同時編集の競合時は取り込みません。</p><div class="form-actions"><button type="button" class="button secondary" data-action="export-csv">CSVを書き出す</button><button type="button" class="button primary" data-action="import-csv">CSVを取り込む</button></div></section>
    </div>`;
}

function currentExpenseClassification(form) {
  const diningClassification = classificationForDiningChoice(form.elements.diningChoice.value);
  if (diningClassification) return diningClassification;
  const [category, subcategory] = String(form.elements.classification.value || "未分類|未分類").split("|");
  return { category, subcategory };
}

function updateDiningButtons(form) {
  const selectedChoice = form.elements.diningChoice.value;
  for (const button of form.querySelectorAll("[data-dining-choice]")) {
    const pressed = button.dataset.diningChoice === selectedChoice;
    button.setAttribute("aria-pressed", String(pressed));
    button.classList.toggle("is-selected", pressed);
  }
}

function setClassificationNote(form, message, { low = false } = {}) {
  const note = form.querySelector("[data-classification-note]");
  note.textContent = message;
  note.classList.toggle("low", low);
}

function updateExpenseSuggestion(form) {
  const description = form.elements.payeeContent.value;
  const result = classifyExpense(description, state.records);
  form.elements.autoCategory.value = result.category;
  form.elements.autoSubcategory.value = result.subcategory;
  form.elements.autoClassificationSource.value = result.source;
  // 専用ボタンで決めた外食分類は、入力中の自動分類で上書きしません。
  if (form.elements.diningChoice.value) {
    setClassificationNote(form, "外食の分類を選択中です。支払先・内容を編集しても、この選択は変わりません。");
    return;
  }
  // 利用者が通常分類を明示した後は、商品名を続けて編集しても選択を保ちます。
  if (form.elements.manualRegularClassification.value !== "false") {
    const current = currentExpenseClassification(form);
    const isExistingClassification = form.elements.manualRegularClassification.value === "existing";
    setClassificationNote(
      form,
      `${isExistingClassification ? "保存済みの通常分類を保持中です" : "通常分類を手動で選択中です"}：${classificationLabel(current.category, current.subcategory)}`,
    );
    return;
  }
  form.elements.classification.value = `${result.category}|${result.subcategory}`;
  if (result.source === "manual-required") {
    setClassificationNote(form, "ランチ・カフェ・会食などは、自費か経費かを上の外食ボタンで選んでください。", { low: true });
    return;
  }
  setClassificationNote(form, `自動分類：${classificationLabel(result.category, result.subcategory)}（${result.source}）`, { low: result.confidence === "low" });
}

function toggleDiningChoice(form, choice) {
  // 同じボタンをもう一度押すと解除します。解除後は現在の内容から通常分類を提案します。
  form.elements.diningChoice.value = form.elements.diningChoice.value === choice ? "" : choice;
  // 外食ボタンを押した時点で、通常分類の明示上書きは使いません。
  form.elements.manualRegularClassification.value = "false";
  updateDiningButtons(form);
  if (form.elements.diningChoice.value) {
    setClassificationNote(form, "外食の分類を選択中です。支払先・内容を編集しても、この選択は変わりません。");
  } else {
    updateExpenseSuggestion(form);
  }
}

function updateSaleTotal(form) {
  const total = SALES_FIELDS.reduce((sum, field) => sum + amount(form.elements[field.key].value), 0);
  form.querySelector("[data-sale-total]").textContent = formatYen(total);
}

function makeSalesRecord(form) {
  const date = form.elements.date.value;
  if (!date) throw new Error("入金申請日を入力してください。");
  const fields = Object.fromEntries(SALES_FIELDS.map((field) => [field.key, amount(form.elements[field.key].value)]));
  const payload = { date, ...fields, collaboratorReward: amount(form.elements.collaboratorReward.value) };
  const old = state.records.find((record) => record.id === form.elements.recordId.value);
  return old ? { ...old, ...payload } : createRecord("sale", payload);
}

function makeExpenseRecord(form) {
  const date = form.elements.date.value;
  const payeeContent = form.elements.payeeContent.value.trim();
  const expenseAmount = amount(form.elements.amount.value);
  const { category, subcategory } = currentExpenseClassification(form);
  const old = state.records.find((record) => record.id === form.elements.recordId.value);
  if (!date || !payeeContent) throw new Error("日付と支払先・内容を入力してください。");
  if (!expenseAmount) throw new Error("金額は¥1以上で入力してください。");
  const keepsLegacyDining = old
    && isLegacyDiningClassification(old.category, old.subcategory)
    && isLegacyDiningClassification(category, subcategory);
  const hasLearnedRegularClassification = form.elements.autoClassificationSource.value === "learned"
    && form.elements.autoCategory.value === category
    && form.elements.autoSubcategory.value === subcategory
    && !isDiningClassification(category, subcategory);
  const canSave = canSaveDiningKeywordExpense({
    hasDiningKeyword: Boolean(hasDiningKeyword(payeeContent)),
    hasDiningChoice: Boolean(form.elements.diningChoice.value),
    keepsLegacyDining,
    hasManualRegularClassification: form.elements.manualRegularClassification.value !== "false",
    hasLearnedRegularClassification,
  });
  if (!canSave) {
    throw new Error("ランチ・カフェ・会食などの外食は、「自費の外食」か「経費の外食」を選んでください。");
  }
  const payload = { date, payeeContent, description: payeeContent, amount: expenseAmount, category, subcategory };
  return old ? { ...old, ...payload } : createRecord("expense", payload);
}

function learnExpenseClassification(nextState, form, record) {
  const normalized = normalizeDescription(record.payeeContent);
  // 外食は支払先が同じでも自費・経費が変わるため、選択内容も旧ルールも学習しません。
  if (!shouldLearnExpenseClassification({
    hasManualRegularClassification: form.elements.manualRegularClassification.value === "true",
    isDiningClassification: isDiningClassification(record.category, record.subcategory),
  })) return nextState;
  const automatic = `${form.elements.autoCategory.value}|${form.elements.autoSubcategory.value}`;
  const manual = form.elements.classification.value;
  if (!normalized || automatic === manual) return nextState;
  const { category, subcategory } = currentExpenseClassification(form);
  const existing = nextState.records.find((item) => item.type === "classification_rule" && !item.deletedAt && !item.purged && normalizeDescription(item.keyword) === normalized);
  const rule = existing
    ? { ...existing, keyword: normalized, category, subcategory }
    : createRecord("classification_rule", { keyword: normalized, category, subcategory });
  return addOrUpdateRecord(nextState, rule);
}

async function handleMainSubmit(event) {
  const form = event.target.closest("form[data-form]");
  if (!form) return;
  event.preventDefault();
  try {
    if (form.dataset.form === "sale") {
      const record = makeSalesRecord(form);
      selectedMonth = monthFromDate(record.date);
      await commitState(addOrUpdateRecord(state, record), form.elements.recordId.value ? "売上を更新しました。" : "週次売上を追加しました。");
      setActiveView("history", { historyFilter: "sales", editingRecordId: "" });
    }
    if (form.dataset.form === "expense") {
      const record = makeExpenseRecord(form);
      selectedMonth = monthFromDate(record.date);
      let nextState = addOrUpdateRecord(state, record);
      nextState = learnExpenseClassification(nextState, form, record);
      await commitState(nextState, form.elements.recordId.value ? "支出を更新しました。" : "支出を追加しました。");
      setActiveView("history", { historyFilter: "all", editingRecordId: "" });
    }
    if (form.dataset.form === "spot-saving") {
      const savingAmount = amount(form.elements.amount.value);
      const existing = recordsForMonth(state, selectedMonth, "spot_saving")[0];
      let nextState = state;
      if (!savingAmount && existing) nextState = softDeleteRecord(state, existing.id);
      else if (savingAmount) {
        const record = existing ? { ...existing, amount: savingAmount, month: selectedMonth } : createRecord("spot_saving", { month: selectedMonth, amount: savingAmount });
        nextState = addOrUpdateRecord(state, record);
      }
      await commitState(nextState, "スポット積立を保存しました。");
    }
  } catch (error) {
    showToast(error.message || "保存できませんでした。");
  }
}

function openFixedDialog(itemKey) {
  const breakdown = fixedCostBreakdown(state, selectedMonth);
  const item = breakdown.find((record) => record.itemKey === itemKey);
  if (!item) return;
  fixedForm.elements["fixed-record-kind"].value = itemKey === "toho-gas" ? "gas-actual" : "fixed-cost";
  fixedForm.elements["fixed-item-key"].value = itemKey;
  fixedForm.elements.amount.value = numberInputValue(item.amount);
  document.querySelector("#fixed-dialog-title").textContent = itemKey === "toho-gas" ? "東邦ガスの当月実額" : item.label;
  document.querySelector("#fixed-dialog-note").textContent = itemKey === "toho-gas"
    ? `${monthLabel(selectedMonth)}だけの実額です。ほかの月の目安は変わりません。`
    : `${monthLabel(selectedMonth)}から先に反映します。過去月の固定費は変わりません。`;
  fixedForm.querySelector("button[type=submit]").textContent = itemKey === "toho-gas" ? "当月実額を保存" : "この月から反映";
  fixedDialog.showModal();
}

async function handleFixedSubmit(event) {
  event.preventDefault();
  const itemKey = fixedForm.elements["fixed-item-key"].value;
  const kind = fixedForm.elements["fixed-record-kind"].value;
  const value = amount(fixedForm.elements.amount.value);
  if (!value) { showToast("金額は¥1以上で入力してください。"); return; }
  const item = fixedCostBreakdown(state, selectedMonth).find((record) => record.itemKey === itemKey);
  try {
    let record;
    if (kind === "gas-actual") {
      const existing = state.records.find((entry) => entry.type === "fixed_override" && entry.itemKey === itemKey && entry.month === selectedMonth && !entry.deletedAt && !entry.purged);
      record = existing
        ? { ...existing, amount: value, valueType: "actual" }
        : createRecord("fixed_override", { itemKey, label: item.label, amount: value, month: selectedMonth, valueType: "actual" });
    } else {
      record = createRecord("fixed_cost", { itemKey, label: item.label, amount: value, effectiveMonth: selectedMonth, valueType: "fixed" });
    }
    await commitState(addOrUpdateRecord(state, record), kind === "gas-actual" ? "東邦ガスの当月実額を保存しました。" : "固定費をこの月から変更しました。");
    fixedDialog.close();
    setActiveView("settings");
  } catch (error) {
    showToast(error.message || "保存できませんでした。");
  }
}

function exportCsv() {
  const blob = new Blob([recordsToCsv(state.records)], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = `monthly-balance-${localDateString()}.csv`;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  showToast("CSVを書き出しました。別の端末で取り込めます。");
}

async function importCsv(file) {
  if (!file) return;
  try {
    const text = await file.text();
    const parsed = csvToRecords(text);
    const merged = mergeRecords(state, parsed.records);
    if (merged.result.aborted) {
      showToast(`同時編集の競合が${merged.result.conflicts.length}件あります。どちらの内容を残すか確認してからCSVを作り直してください。`);
      return;
    }
    const { added, updated, skipped } = merged.result;
    const ok = window.confirm(`CSVを取り込みますか？\n追加: ${added}件 / 更新: ${updated}件 / 変更なし: ${skipped}件\n既存明細はこの内容だけでは消えません。`);
    if (!ok) return;
    await commitState(merged.state, `CSVを取り込みました（追加${added}件・更新${updated}件）。`);
  } catch (error) {
    showToast(`CSVは取り込みませんでした：${error.message || "形式を確認してください。"}`);
  } finally {
    csvFileInput.value = "";
  }
}

async function handleMainClick(event) {
  const button = event.target.closest("button");
  if (!button || !state) return;
  if (button.dataset.diningChoice) {
    const form = button.closest("form[data-form=expense]");
    if (form) toggleDiningChoice(form, button.dataset.diningChoice);
    return;
  }
  if (button.dataset.monthShift) {
    selectedMonth = shiftMonth(selectedMonth, Number(button.dataset.monthShift));
    renderApp();
    return;
  }
  if (button.dataset.nav) { setActiveView(button.dataset.nav, { editingRecordId: "" }); return; }
  if (button.dataset.detail) { setActiveView("history", { historyFilter: button.dataset.detail, editingRecordId: "" }); return; }
  if (button.dataset.openFixed) { openFixedDialog(button.dataset.openFixed); return; }
  if (button.dataset.action === "cancel-edit") { setActiveView("history", { editingRecordId: "" }); return; }
  if (button.dataset.action === "edit") {
    const record = state.records.find((item) => item.id === button.dataset.recordId);
    if (record) setActiveView(record.type === "sale" ? "sales" : "expense", { editingRecordId: record.id });
    return;
  }
  if (button.dataset.action === "delete") {
    const record = state.records.find((item) => item.id === button.dataset.recordId);
    if (record && window.confirm("ゴミ箱へ移動します。30日間は復元できます。")) await commitState(softDeleteRecord(state, record.id), "ゴミ箱へ移動しました。");
    return;
  }
  if (button.dataset.action === "restore") {
    const record = state.records.find((item) => item.id === button.dataset.recordId);
    if (record && !record.purged) await commitState(restoreRecord(state, record.id), "明細を復元しました。");
    return;
  }
  if (button.dataset.action === "clear-gas") {
    const record = state.records.find((item) => item.type === "fixed_override" && item.itemKey === "toho-gas" && item.month === selectedMonth && !item.deletedAt && !item.purged);
    if (record && window.confirm(`${monthLabel(selectedMonth)}の東邦ガス実額を目安へ戻します。`)) await commitState(softDeleteRecord(state, record.id), "東邦ガスを目安に戻しました。");
    return;
  }
  if (button.dataset.action === "export-csv") { exportCsv(); return; }
  if (button.dataset.action === "import-csv") { csvFileInput.click(); }
}

function handleMainInput(event) {
  const form = event.target.closest("form[data-form]");
  if (!form) return;
  if (form.dataset.form === "sale") updateSaleTotal(form);
  if (form.dataset.form === "expense" && event.target.name === "payeeContent") updateExpenseSuggestion(form);
}

function handleMainChange(event) {
  const form = event.target.closest("form[data-form]");
  if (form?.dataset.form === "expense" && event.target.name === "classification") {
    // 通常分類を選び直したら、外食ボタンの選択は明示的に解除します。
    // これで保存時に専用ボタンの値が通常分類を上書きすることはありません。
    form.elements.diningChoice.value = "";
    form.elements.manualRegularClassification.value = "true";
    updateDiningButtons(form);
    setClassificationNote(form, "手動で分類を選択中です。同じ支払先・内容は次回からこの分類を提案します。");
  }
}

document.querySelector(".bottom-nav").addEventListener("click", handleMainClick);
mainContent.addEventListener("click", handleMainClick);
mainContent.addEventListener("submit", handleMainSubmit);
mainContent.addEventListener("input", handleMainInput);
mainContent.addEventListener("change", handleMainChange);
document.querySelector("#lock-button").addEventListener("click", () => lockApp());
fixedForm.addEventListener("submit", handleFixedSubmit);
for (const button of document.querySelectorAll("[data-close-dialog]")) button.addEventListener("click", () => fixedDialog.close());
csvFileInput.addEventListener("change", () => importCsv(csvFileInput.files?.[0]));

// 操作があるたびに10分タイマーを引き直します。ロック中は何もしません。
for (const eventName of ["pointerdown", "keydown", "touchstart"]) {
  document.addEventListener(eventName, resetAutoLock, { capture: true, passive: eventName !== "keydown" });
}
// タブ凍結や端末スリープ中はsetTimeoutが動かないことがあるため、復帰時に実経過時間を確認します。
for (const eventName of ["focus", "pageshow"]) window.addEventListener(eventName, lockIfInactive);
document.addEventListener("visibilitychange", lockIfInactive);

if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => navigator.serviceWorker.register("./service-worker.js").catch(() => {
    // PWA登録に失敗しても、端末内アプリ本体は通常どおり使えます。
  }));
}

showAuth();
