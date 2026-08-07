import { APP_NAME, APP_SCHEMA_VERSION, SALES_FIELDS } from "./config.js";
import { amount, createRecord, monthFromDate } from "./model.js";

// CSVは端末間の共有用です。説明列を残したまま payee_content を追加し、
// 以前の説明列だけを持つCSVも読めるようにしています。
export const CSV_HEADERS = [
  "schema_version",
  "app_name",
  "record_id",
  "record_type",
  "created_at",
  "updated_at",
  "deleted_at",
  "purged",
  "revision",
  "source_device",
  "date",
  "month",
  "title",
  "payee_content",
  "description",
  "amount",
  "category",
  "subcategory",
  "effective_month",
  "item_key",
  "value_type",
  "main_mercari",
  "sub_mercari",
  "main_yahoo",
  "sub_yahoo",
  "other_sales",
  "collaborator_reward",
  "keyword",
  "payload_json",
];

export const ALLOWED_RECORD_TYPES = new Set([
  "sale",
  "expense",
  "fixed_cost",
  "fixed_override",
  "fixed_saving",
  "spot_saving",
  "classification_rule",
]);

// v1では旧「会食・外食」だけ、v2では旧値と新しい外食2分類を読めます。
// CSVの形式番号ごとに許可値を分け、古いアプリが知らない分類をv1として
// 紛れ込ませないようにします。
const V1_ALLOWED_CATEGORIES = new Map([
  ["仕入れ", new Set(["アパスク", "外仕入れ", "ネット仕入れ"])],
  ["事業経費", new Set(["備品・消耗品", "車・交通費", "その他事業経費"])],
  ["生活費", new Set(["食費", "日用品", "会食・外食", "雑費"])],
  ["未分類", new Set(["未分類"])],
]);

const V2_ALLOWED_CATEGORIES = new Map([
  ["仕入れ", new Set(["アパスク", "外仕入れ", "ネット仕入れ"])],
  ["事業経費", new Set(["備品・消耗品", "車・交通費", "その他事業経費", "外食（経費）"])],
  ["生活費", new Set(["食費", "日用品", "会食・外食", "外食（自費）", "雑費"])],
  ["未分類", new Set(["未分類"])],
]);

const ALLOWED_CATEGORIES_BY_SCHEMA = new Map([
  [1, V1_ALLOWED_CATEGORIES],
  [2, V2_ALLOWED_CATEGORIES],
]);

function safeSpreadsheetText(value) {
  const text = String(value ?? "");
  // Excel等は空白・タブの後にある式も評価するため、制御文字を含めて確認します。
  return /^[\s\u0000-\u001F\u007F]*[=+\-@]/.test(text) ? `'${text}` : text;
}

function restoreSpreadsheetText(value) {
  const text = String(value ?? "");
  return /^'(?=[\s\u0000-\u001F\u007F]*[=+\-@])/.test(text) ? text.slice(1) : text;
}

function csvCell(value) {
  const text = safeSpreadsheetText(value).replace(/"/g, '""');
  return /[",\r\n]/.test(text) ? `"${text}"` : text;
}

function recordTitle(record) {
  if (record.type === "sale") return "週次売上";
  if (record.type === "expense") return record.payeeContent || record.description || "支出";
  if (["fixed_cost", "fixed_override", "fixed_saving"].includes(record.type)) return record.label || record.itemKey;
  if (record.type === "spot_saving") return "スポット積立";
  if (record.type === "classification_rule") return "自動分類ルール";
  return record.type;
}

export function recordsToCsv(records) {
  const lines = [CSV_HEADERS.map(csvCell).join(",")];
  for (const record of records) {
    const payeeContent = record.payeeContent || record.description || "";
    const row = {
      schema_version: APP_SCHEMA_VERSION,
      app_name: APP_NAME,
      record_id: record.id,
      record_type: record.type,
      created_at: record.createdAt,
      updated_at: record.updatedAt,
      deleted_at: record.deletedAt || "",
      purged: record.purged ? "true" : "false",
      revision: Number(record.revision) || 0,
      source_device: record.sourceDevice || "",
      date: record.date || "",
      month: record.month || "",
      title: recordTitle(record),
      payee_content: payeeContent,
      // description は既存CSV利用者のため同じ値を保持します。
      description: record.description || payeeContent,
      amount: record.amount ?? "",
      category: record.category || "",
      subcategory: record.subcategory || "",
      effective_month: record.effectiveMonth || "",
      item_key: record.itemKey || "",
      value_type: record.valueType || "",
      main_mercari: record.mainMercari ?? "",
      sub_mercari: record.subMercari ?? "",
      main_yahoo: record.mainYahoo ?? "",
      sub_yahoo: record.subYahoo ?? "",
      other_sales: record.otherSales ?? "",
      collaborator_reward: record.collaboratorReward ?? "",
      keyword: record.keyword || "",
      payload_json: JSON.stringify(record),
    };
    lines.push(CSV_HEADERS.map((header) => csvCell(row[header])).join(","));
  }
  return `\uFEFF${lines.join("\r\n")}`;
}

/** RFC 4180に必要な範囲のCSV parser。壊れた引用符は黙って取り込みません。 */
export function parseCsv(text) {
  const source = String(text || "").replace(/^\uFEFF/, "");
  const rows = [];
  let row = [];
  let field = "";
  let quoted = false;
  let justClosedQuote = false;

  for (let index = 0; index < source.length; index += 1) {
    const char = source[index];
    const next = source[index + 1];
    if (quoted) {
      if (char === '"' && next === '"') {
        field += '"';
        index += 1;
      } else if (char === '"') {
        quoted = false;
        justClosedQuote = true;
      } else {
        field += char;
      }
    } else if (char === '"') {
      if (field) throw new Error("CSVの引用符の位置が正しくありません。");
      quoted = true;
      justClosedQuote = false;
    } else if (char === ",") {
      row.push(field);
      field = "";
      justClosedQuote = false;
    } else if (char === "\n") {
      row.push(field.replace(/\r$/, ""));
      rows.push(row);
      row = [];
      field = "";
      justClosedQuote = false;
    } else if (char === "\r" && justClosedQuote && next === "\n") {
      // CRLFは次の改行処理で行を確定します。
    } else {
      if (justClosedQuote) throw new Error("CSVの引用符の後に不正な文字があります。");
      field += char;
    }
  }
  if (quoted) throw new Error("CSVの引用符が閉じられていません。");
  if (field || row.length) {
    row.push(field.replace(/\r$/, ""));
    rows.push(row);
  }
  return rows;
}

function isIsoDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value || "")) return false;
  const [year, month, day] = value.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

function isMonth(value) {
  return /^\d{4}-(0[1-9]|1[0-2])$/.test(value || "");
}

function isIsoTimestamp(value) {
  return Boolean(value) && !Number.isNaN(new Date(value).getTime());
}

function hasValidAmount(value) {
  if (value === "" || value === undefined || value === null) return false;
  const text = String(value).replace(/[¥￥,，\s]/g, "");
  return /^\d+(?:\.0+)?$/.test(text) && Number.isSafeInteger(Number(text)) && Number(text) >= 0;
}

function validateCategory(record, schemaVersion) {
  const permittedSubcategories = ALLOWED_CATEGORIES_BY_SCHEMA.get(schemaVersion)?.get(record.category);
  return Boolean(permittedSubcategories && permittedSubcategories.has(record.subcategory));
}

function normalizedColumnEntry(entry) {
  const date = restoreSpreadsheetText(entry.date);
  const month = restoreSpreadsheetText(entry.month) || monthFromDate(date);
  const payeeContent = restoreSpreadsheetText(entry.payee_content || entry.description);
  const base = {
    date,
    payeeContent,
    description: restoreSpreadsheetText(entry.description || payeeContent),
    amount: entry.amount === "" ? undefined : amount(entry.amount),
    category: restoreSpreadsheetText(entry.category),
    subcategory: restoreSpreadsheetText(entry.subcategory),
    effectiveMonth: restoreSpreadsheetText(entry.effective_month),
    itemKey: restoreSpreadsheetText(entry.item_key),
    valueType: restoreSpreadsheetText(entry.value_type),
    keyword: restoreSpreadsheetText(entry.keyword),
  };
  // 売上・支出の月はdateからモデルが毎回計算します。ここで保存すると、
  // 古い端末のmonth無しレコードとの同revision競合を起こすため持ちません。
  if (["fixed_override", "spot_saving"].includes(entry.record_type)) base.month = month;
  if (entry.record_type === "sale") {
    Object.assign(base, {
      mainMercari: amount(entry.main_mercari),
      subMercari: amount(entry.sub_mercari),
      mainYahoo: amount(entry.main_yahoo),
      subYahoo: amount(entry.sub_yahoo),
      otherSales: amount(entry.other_sales),
      collaboratorReward: amount(entry.collaborator_reward),
    });
  }
  if (["fixed_cost", "fixed_override", "fixed_saving"].includes(entry.record_type)) {
    // 固定費の名称はpayloadだけに任せず、利用者が確認するtitle列からも復元します。
    base.label = restoreSpreadsheetText(entry.title);
  }
  Object.keys(base).forEach((key) => (base[key] === "" || base[key] === undefined ? delete base[key] : null));
  return createRecord(entry.record_type, base, {
    id: entry.record_id,
    createdAt: entry.created_at,
    updatedAt: entry.updated_at,
    deletedAt: entry.deleted_at,
    purged: entry.purged === "true",
    revision: Number(entry.revision) || 0,
    sourceDevice: entry.source_device,
  });
}

function payloadRecord(entry) {
  if (!entry.payload_json) return null;
  try {
    const parsed = JSON.parse(entry.payload_json);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("payload_jsonがオブジェクトではありません");
    return parsed;
  } catch (error) {
    throw new Error(`payload_jsonを読み取れません: ${error.message}`);
  }
}

function validateMetadata(entry, lineNumber) {
  if (String(entry.app_name) !== APP_NAME) throw new Error(`${lineNumber}行目: このアプリ用ではないCSVです。`);
  // 形式番号は整数文字列だけを受け付けます（例: "2.0" は許可しません）。
  if (!/^\d+$/.test(String(entry.schema_version))) throw new Error(`${lineNumber}行目: 対応していないCSV形式です。`);
  const schemaVersion = Number(entry.schema_version);
  if (!ALLOWED_CATEGORIES_BY_SCHEMA.has(schemaVersion)) throw new Error(`${lineNumber}行目: 対応していないCSV形式です。`);
  if (!entry.record_id || !ALLOWED_RECORD_TYPES.has(entry.record_type)) throw new Error(`${lineNumber}行目: 管理IDまたは明細種別が不正です。`);
  if (!isIsoTimestamp(entry.created_at) || !isIsoTimestamp(entry.updated_at)) throw new Error(`${lineNumber}行目: 作成・更新日時が不正です。`);
  if (entry.deleted_at && !isIsoTimestamp(entry.deleted_at)) throw new Error(`${lineNumber}行目: 削除日時が不正です。`);
  if (!["", "true", "false"].includes(entry.purged)) throw new Error(`${lineNumber}行目: purged列が不正です。`);
  if (!/^\d+$/.test(String(entry.revision ?? "0"))) throw new Error(`${lineNumber}行目: revision列が不正です。`);
  return schemaVersion;
}

function validateVisibleColumns(entry, lineNumber) {
  // payload_jsonの有無にかかわらず、利用者が目で確認する主要列も検証します。
  // これにより、CSV表面と実際に取り込む内容が食い違うファイルを避けます。
  if (entry.purged === "true") return;
  if (["sale", "expense"].includes(entry.record_type) && !isIsoDate(entry.date)) {
    throw new Error(`${lineNumber}行目: date列が不正です。`);
  }
  if (["sale", "expense"].includes(entry.record_type) && entry.month) {
    const visibleMonth = restoreSpreadsheetText(entry.month);
    if (!isMonth(visibleMonth) || visibleMonth !== monthFromDate(restoreSpreadsheetText(entry.date))) {
      throw new Error(`${lineNumber}行目: date列とmonth列が一致しません。`);
    }
  }
  if (entry.record_type === "expense" && !hasValidAmount(entry.amount)) {
    throw new Error(`${lineNumber}行目: amount列が不正です。`);
  }
  if (entry.record_type === "sale") {
    for (const column of ["main_mercari", "sub_mercari", "main_yahoo", "sub_yahoo", "other_sales", "collaborator_reward"]) {
      if (!hasValidAmount(entry[column] || 0)) throw new Error(`${lineNumber}行目: 売上または報酬の列が不正です。`);
    }
  }
  if (["fixed_cost", "fixed_saving", "fixed_override", "spot_saving"].includes(entry.record_type) && !hasValidAmount(entry.amount)) {
    throw new Error(`${lineNumber}行目: amount列が不正です。`);
  }
  if (entry.record_type === "expense") {
    const payeeContent = restoreSpreadsheetText(entry.payee_content);
    const description = restoreSpreadsheetText(entry.description);
    if (entry.payee_content && description && payeeContent !== description) {
      throw new Error(`${lineNumber}行目: payee_content列とdescription列の内容が一致しません。`);
    }
  }
}

function validateRecord(record, lineNumber, schemaVersion) {
  if (!record || typeof record !== "object" || !record.id || !ALLOWED_RECORD_TYPES.has(record.type)) {
    throw new Error(`${lineNumber}行目: 明細の管理情報が不正です。`);
  }
  if (!isIsoTimestamp(record.createdAt) || !isIsoTimestamp(record.updatedAt)) throw new Error(`${lineNumber}行目: 明細の日時が不正です。`);
  if (record.purged) return; // 永久墓標は個人情報を消した最小情報だけで有効です。

  if (["sale", "expense"].includes(record.type) && !isIsoDate(record.date)) {
    throw new Error(`${lineNumber}行目: 日付が不正です。`);
  }
  if (record.month && !isMonth(record.month)) throw new Error(`${lineNumber}行目: 月が不正です。`);
  if (["sale", "expense"].includes(record.type) && record.month && record.month !== monthFromDate(record.date)) {
    throw new Error(`${lineNumber}行目: 日付と月が一致しません。`);
  }
  if (record.type === "sale") {
    for (const field of SALES_FIELDS) {
      if (!hasValidAmount(record[field.key] ?? 0)) throw new Error(`${lineNumber}行目: 売上額が不正です。`);
    }
    if (!hasValidAmount(record.collaboratorReward ?? 0)) throw new Error(`${lineNumber}行目: 報酬額が不正です。`);
  }
  if (record.type === "expense") {
    if (!record.payeeContent && !record.description) throw new Error(`${lineNumber}行目: 支払先・内容がありません。`);
    if (record.payeeContent && record.description && record.payeeContent !== record.description) {
      throw new Error(`${lineNumber}行目: 支払先・内容の互換列が一致しません。`);
    }
    if (!hasValidAmount(record.amount)) throw new Error(`${lineNumber}行目: 金額が不正です。`);
    if (!validateCategory(record, schemaVersion)) throw new Error(`${lineNumber}行目: 分類が不正です。`);
  }
  if (["fixed_cost", "fixed_saving", "fixed_override", "spot_saving"].includes(record.type)) {
    if (!hasValidAmount(record.amount)) throw new Error(`${lineNumber}行目: 金額が不正です。`);
  }
  if (["fixed_cost", "fixed_saving"].includes(record.type) && (!record.itemKey || !isMonth(record.effectiveMonth))) {
    throw new Error(`${lineNumber}行目: 固定額の適用月または項目が不正です。`);
  }
  if (record.type === "fixed_override" && (!record.itemKey || !isMonth(record.month))) {
    throw new Error(`${lineNumber}行目: 東邦ガス実額の対象月または項目が不正です。`);
  }
  if (record.type === "spot_saving" && !isMonth(record.month || monthFromDate(record.date))) {
    throw new Error(`${lineNumber}行目: スポット積立の対象月が不正です。`);
  }
  if (record.type === "classification_rule" && (!record.keyword || !validateCategory(record, schemaVersion))) {
    throw new Error(`${lineNumber}行目: 分類ルールが不正です。`);
  }
}

function recordMatchesMetadata(record, entry) {
  return record.id === entry.record_id
    && record.type === entry.record_type
    && record.createdAt === entry.created_at
    && record.updatedAt === entry.updated_at
    && (record.deletedAt || "") === entry.deleted_at
    && Boolean(record.purged) === (entry.purged === "true")
    && Number(record.revision || 0) === Number(entry.revision || 0)
    && (record.sourceDevice || "") === entry.source_device;
}

function normalAmount(value) {
  return amount(value ?? 0);
}

function recordMonth(record) {
  return record.month || monthFromDate(record.date);
}

/**
 * payload_jsonの未知の将来フィールドは残しつつ、現在の仕様で意味を持つ値だけを
 * 同じ形にそろえます。明示列とpayloadのどちらかだけを改変したCSVはここで拒否します。
 */
function semanticRecord(record) {
  const base = {
    id: record.id,
    type: record.type,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
    deletedAt: record.deletedAt || "",
    purged: Boolean(record.purged),
    revision: Number(record.revision) || 0,
    sourceDevice: record.sourceDevice || "",
  };
  if (base.purged) return base;

  if (record.type === "sale") {
    return {
      ...base,
      date: record.date || "",
      month: monthFromDate(record.date),
      mainMercari: normalAmount(record.mainMercari),
      subMercari: normalAmount(record.subMercari),
      mainYahoo: normalAmount(record.mainYahoo),
      subYahoo: normalAmount(record.subYahoo),
      otherSales: normalAmount(record.otherSales),
      collaboratorReward: normalAmount(record.collaboratorReward),
    };
  }
  if (record.type === "expense") {
    return {
      ...base,
      date: record.date || "",
      month: monthFromDate(record.date),
      // descriptionは旧CSVとの互換用なので、支払先・内容として1つに正規化します。
      payeeContent: record.payeeContent || record.description || "",
      amount: normalAmount(record.amount),
      category: record.category || "",
      subcategory: record.subcategory || "",
    };
  }
  if (["fixed_cost", "fixed_saving"].includes(record.type)) {
    return {
      ...base,
      label: record.label || "",
      amount: normalAmount(record.amount),
      effectiveMonth: record.effectiveMonth || "",
      itemKey: record.itemKey || "",
      valueType: record.valueType || "",
    };
  }
  if (record.type === "fixed_override") {
    return {
      ...base,
      label: record.label || "",
      amount: normalAmount(record.amount),
      month: recordMonth(record),
      itemKey: record.itemKey || "",
      valueType: record.valueType || "",
    };
  }
  if (record.type === "spot_saving") {
    return { ...base, amount: normalAmount(record.amount), month: recordMonth(record) };
  }
  if (record.type === "classification_rule") {
    return {
      ...base,
      keyword: record.keyword || "",
      category: record.category || "",
      subcategory: record.subcategory || "",
    };
  }
  return base;
}

function stableJson(value) {
  return JSON.stringify(Object.keys(value).sort().reduce((result, key) => {
    result[key] = value[key];
    return result;
  }, {}));
}

function assertPayloadMatchesColumns(fromColumns, payload, entry, lineNumber, schemaVersion) {
  if (!payload) return fromColumns;
  if (!recordMatchesMetadata(payload, entry)) {
    throw new Error(`${lineNumber}行目: 管理列とpayload_jsonの内容が一致しません。`);
  }
  // payload側も単独で検証し、正規化時に不正値を黙って補正しません。
  validateRecord(payload, lineNumber, schemaVersion);
  const visible = semanticRecord(fromColumns);
  const hidden = semanticRecord(payload);
  if (stableJson(visible) !== stableJson(hidden)) {
    throw new Error(`${lineNumber}行目: 明示列とpayload_jsonの内容が一致しません。`);
  }
  // titleも固定費名として意味を持つため照合します。ほかの種別では派生表示です。
  if (["fixed_cost", "fixed_override", "fixed_saving"].includes(payload.type)
    && restoreSpreadsheetText(entry.title) !== recordTitle(payload)) {
    throw new Error(`${lineNumber}行目: title列とpayload_jsonの内容が一致しません。`);
  }
  // 永久墓標は個人情報を残さない設計なので、payload内の未知項目も持ち込みません。
  if (fromColumns.purged) return fromColumns;
  // 照合済みのpayloadを保つことで、「未指定」と「¥0」を同じ意味として扱う
  // 旧売上データの自己CSV往復も競合にしません。未知の将来フィールドも残ります。
  const normalized = { ...payload };
  if (["sale", "expense"].includes(normalized.type)) delete normalized.month;
  return normalized;
}

/**
 * 1件でも不正なら例外にするため、呼び出し元は結果を受け取るまで保存しません。
 * これで壊れたCSVが一部だけ取り込まれることを防げます。
 */
export function csvToRecords(text) {
  const rows = parseCsv(text);
  if (rows.length < 2) throw new Error("CSVに読み込める明細がありません。");
  const headers = rows[0];
  // descriptionだけを持つ初期CSVを読めるよう、payee_contentとrevisionは省略可です。
  const requiredHeaders = CSV_HEADERS.filter((header) => !["payee_content", "revision"].includes(header));
  for (const required of requiredHeaders) {
    if (!headers.includes(required)) throw new Error(`必要な列「${required}」がありません。`);
  }
  if (new Set(headers).size !== headers.length) throw new Error("CSVの列名が重複しています。");

  const records = [];
  let fileSchemaVersion = null;
  for (let rowIndex = 1; rowIndex < rows.length; rowIndex += 1) {
    const values = rows[rowIndex];
    if (values.every((value) => !value)) continue;
    const entry = Object.fromEntries(headers.map((header, index) => [header, values[index] ?? ""]));
    const lineNumber = rowIndex + 1;
    const schemaVersion = validateMetadata(entry, lineNumber);
    if (fileSchemaVersion !== null && fileSchemaVersion !== schemaVersion) {
      throw new Error(`${lineNumber}行目: CSV内で形式番号が混在しています。`);
    }
    fileSchemaVersion = schemaVersion;
    validateVisibleColumns(entry, lineNumber);
    const fromColumns = normalizedColumnEntry(entry);
    validateRecord(fromColumns, lineNumber, schemaVersion);
    const record = assertPayloadMatchesColumns(fromColumns, payloadRecord(entry), entry, lineNumber, schemaVersion);
    // 新しい payee_content を持たない旧形式でも、descriptionを結合欄として扱います。
    if (record.type === "expense" && !record.payeeContent) record.payeeContent = record.description || "";
    validateRecord(record, lineNumber, schemaVersion);
    records.push(record);
  }
  if (!records.length) throw new Error("CSVに読み込める明細がありません。");
  return { records, warnings: [] };
}
