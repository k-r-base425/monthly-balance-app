import test from "node:test";
import assert from "node:assert/strict";
import { csvToRecords, parseCsv, recordsToCsv } from "../src/csv.js";
import { APP_SCHEMA_VERSION } from "../src/config.js";
import { addOrUpdateRecord, createInitialState, createRecord, mergeRecords } from "../src/model.js";

// テスト用のCSV再構築。行を意図的に改変してもRFC 4180の引用は保ちます。
function writeCsv(rows) {
  const cell = (value) => {
    const text = String(value ?? "").replace(/"/g, '""');
    return /[",\r\n]/.test(text) ? `"${text}"` : text;
  };
  return `\uFEFF${rows.map((row) => row.map(cell).join(",")).join("\r\n")}`;
}

function changeColumn(csv, column, value) {
  const rows = parseCsv(csv);
  const index = rows[0].indexOf(column);
  rows[1][index] = value;
  return writeCsv(rows);
}

function changePayload(csv, mutate) {
  const rows = parseCsv(csv);
  const index = rows[0].indexOf("payload_json");
  const payload = JSON.parse(rows[1][index]);
  mutate(payload);
  rows[1][index] = JSON.stringify(payload);
  return writeCsv(rows);
}

test("カンマ・改行・引用符を含む明細をCSVで往復できる", () => {
  const record = createRecord("expense", {
    date: "2026-08-05",
    description: "Amazon, コピー用紙\nA4 \"白\"",
    amount: 1_100,
    category: "事業経費",
    subcategory: "備品・消耗品",
  });
  const csv = recordsToCsv([record]);
  const parsed = csvToRecords(csv);
  assert.equal(parsed.records.length, 1);
  assert.equal(parsed.records[0].description, record.description);
  assert.equal(parsed.records[0].amount, 1_100);
});

test("CSVの危険な先頭記号は表計算ソフト向けに無効化する", () => {
  const record = createRecord("expense", {
    date: "2026-08-05",
    description: "=1+1",
    payeeContent: "=1+1",
    amount: 100,
    category: "未分類",
    subcategory: "未分類",
  });
  const csv = recordsToCsv([record]);
  assert.match(csv, /'=1\+1/);
  const parsed = csvToRecords(csv);
  assert.equal(parsed.records[0].description, "=1+1");
});

test("先頭のタブ・空白の後にある式も表計算ソフト向けに無効化し、再取込できる", () => {
  const record = createRecord("expense", {
    date: "2026-08-05",
    payeeContent: "\t=1+1",
    description: "\t=1+1",
    amount: 100,
    category: "未分類",
    subcategory: "未分類",
  });
  const csv = recordsToCsv([record]);
  assert.match(csv, /'\t=1\+1/);
  assert.equal(csvToRecords(csv).records[0].payeeContent, "\t=1+1");
});

test("アプリ名・日付・金額が不正なCSVは読み込みを拒否する", () => {
  const record = createRecord("expense", {
    date: "2026-08-05",
    payeeContent: "Amazon 洗剤",
    amount: 100,
    category: "生活費",
    subcategory: "日用品",
  });
  const broken = recordsToCsv([record]).replace("月次収支", "別アプリ");
  assert.throws(() => csvToRecords(broken), /このアプリ用ではないCSV/);
});

test("表示金額999とpayload_json金額100の不一致は行番号付きで拒否する", () => {
  const record = createRecord("expense", {
    date: "2026-08-05", payeeContent: "Amazon 洗剤", description: "Amazon 洗剤", amount: 100, category: "生活費", subcategory: "日用品",
  });
  const csv = changeColumn(recordsToCsv([record]), "amount", "999");
  assert.throws(() => csvToRecords(csv), /2行目: 明示列とpayload_jsonの内容が一致しません/);
});

test("表示金額100とpayload_json金額999の不一致は行番号付きで拒否する", () => {
  const record = createRecord("expense", {
    date: "2026-08-05", payeeContent: "Amazon 洗剤", description: "Amazon 洗剤", amount: 100, category: "生活費", subcategory: "日用品",
  });
  const csv = changePayload(recordsToCsv([record]), (payload) => { payload.amount = 999; });
  assert.throws(() => csvToRecords(csv), /2行目: 明示列とpayload_jsonの内容が一致しません/);
});

test("売上の5項目・報酬、日付、支払先・分類、固定費、keywordの不一致を拒否する", () => {
  const sale = createRecord("sale", {
    date: "2026-08-05", mainMercari: 100, subMercari: 200, mainYahoo: 300, subYahoo: 400, otherSales: 500, collaboratorReward: 50,
  });
  for (const column of ["date", "main_mercari", "sub_mercari", "main_yahoo", "sub_yahoo", "other_sales", "collaborator_reward"]) {
    assert.throws(() => csvToRecords(changeColumn(recordsToCsv([sale]), column, column === "date" ? "2026-08-06" : "999")), /2行目: 明示列とpayload_json/);
  }

  const expense = createRecord("expense", {
    date: "2026-08-05", payeeContent: "Amazon 洗剤", description: "Amazon 洗剤", amount: 100, category: "生活費", subcategory: "日用品",
  });
  for (const [column, value] of [["payee_content", "Amazon コピー用紙"], ["category", "事業経費"], ["subcategory", "備品・消耗品"]]) {
    assert.throws(() => csvToRecords(changeColumn(recordsToCsv([expense]), column, value)), /2行目:/);
  }

  const fixed = createRecord("fixed_cost", {
    itemKey: "test", label: "テスト固定費", amount: 100, effectiveMonth: "2026-08", valueType: "fixed",
  });
  for (const [column, value] of [["amount", "999"], ["effective_month", "2026-09"], ["item_key", "other"], ["value_type", "actual"], ["title", "別の固定費"]]) {
    assert.throws(() => csvToRecords(changeColumn(recordsToCsv([fixed]), column, value)), /2行目:/);
  }

  const rule = createRecord("classification_rule", { keyword: "amazon 洗剤", category: "生活費", subcategory: "日用品" });
  assert.throws(() => csvToRecords(changeColumn(recordsToCsv([rule]), "keyword", "amazon ケーブル")), /2行目: 明示列とpayload_json/);
});

test("payload_jsonがない旧CSVは明示列だけから安全に読み込める", () => {
  const record = createRecord("expense", {
    date: "2026-08-05", payeeContent: "Amazon 洗剤", description: "Amazon 洗剤", amount: 100, category: "生活費", subcategory: "日用品",
  });
  const csv = changeColumn(recordsToCsv([record]), "payload_json", "");
  assert.equal(csvToRecords(csv).records[0].amount, 100);
});

test("CSVはv2で書き出し、v1の旧外食分類を保存値のまま読み込める", () => {
  const legacyRecord = createRecord("expense", {
    date: "2026-08-05", payeeContent: "旧会食", description: "旧会食", amount: 1_200, category: "生活費", subcategory: "会食・外食",
  });
  const v2Csv = recordsToCsv([legacyRecord]);
  const rows = parseCsv(v2Csv);
  assert.equal(rows[1][rows[0].indexOf("schema_version")], String(APP_SCHEMA_VERSION));
  assert.equal(csvToRecords(v2Csv).records[0].subcategory, "会食・外食");

  const v1Csv = changeColumn(v2Csv, "schema_version", "1");
  const parsed = csvToRecords(v1Csv);
  assert.equal(parsed.records[0].subcategory, "会食・外食");
  assert.equal(parsed.records[0].amount, 1_200);
});

test("v2は新旧の外食分類を安全に往復し、v1に新分類があるCSVは拒否する", () => {
  const personal = createRecord("expense", {
    date: "2026-08-05", payeeContent: "家族ランチ", description: "家族ランチ", amount: 1_000, category: "生活費", subcategory: "外食（自費）",
  });
  const business = createRecord("expense", {
    date: "2026-08-06", payeeContent: "取引先会食", description: "取引先会食", amount: 2_000, category: "事業経費", subcategory: "外食（経費）",
  });
  const v2Csv = recordsToCsv([personal, business]);
  const parsed = csvToRecords(v2Csv);
  assert.deepEqual(parsed.records.map((record) => [record.category, record.subcategory]), [
    ["生活費", "外食（自費）"],
    ["事業経費", "外食（経費）"],
  ]);
  assert.throws(() => csvToRecords(changeColumn(recordsToCsv([personal]), "schema_version", "1")), /分類が不正/);
});

test("初期固定費・固定積立を含む全明細はCSV往復後も同期競合にならない", () => {
  const state = createInitialState("2026-08");
  const parsed = csvToRecords(recordsToCsv(state.records));
  const merged = mergeRecords(state, parsed.records);
  assert.equal(parsed.records.length, 15);
  assert.equal(merged.result.aborted, false);
  assert.equal(merged.result.conflicts.length, 0);
});

test("売上・支出を含む自アプリCSVの自己往復は競合も更新も発生しない", () => {
  let state = createInitialState("2026-08");
  state = addOrUpdateRecord(state, createRecord("sale", {
    date: "2026-08-05", mainMercari: 1_000, collaboratorReward: 100,
  }));
  state = addOrUpdateRecord(state, createRecord("expense", {
    date: "2026-08-06", payeeContent: "Amazon 洗剤", description: "Amazon 洗剤", amount: 500, category: "生活費", subcategory: "日用品",
  }));
  const parsed = csvToRecords(recordsToCsv(state.records));
  const merged = mergeRecords(state, parsed.records);
  assert.equal(merged.result.aborted, false);
  assert.equal(merged.result.conflicts.length, 0);
  assert.equal(merged.result.added, 0);
  assert.equal(merged.result.updated, 0);
  assert.equal(merged.result.skipped, state.records.length);
  assert.equal("month" in parsed.records.find((record) => record.type === "sale"), false);
  assert.equal("month" in parsed.records.find((record) => record.type === "expense"), false);
});
