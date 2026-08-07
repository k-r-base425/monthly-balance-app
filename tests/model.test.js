import test from "node:test";
import assert from "node:assert/strict";
import {
  addOrUpdateRecord,
  createInitialState,
  createRecord,
  fixedCostBreakdown,
  mergeRecords,
  monthlySummary,
  purgeExpiredTrash,
  saleTotal,
} from "../src/model.js";

test("初期固定費と固定積立が合意額になる", () => {
  const state = createInitialState("2026-08");
  const fixedTotal = fixedCostBreakdown(state, "2026-08")
    .reduce((sum, record) => sum + record.amount, 0);
  const summary = monthlySummary(state, "2026-08");
  assert.equal(fixedTotal, 220_209);
  assert.equal(summary.fixedSaving, 12_000);
});

test("週次売上5項目と協業報酬を月次集計する", () => {
  let state = createInitialState("2026-08");
  const sale = createRecord("sale", {
    date: "2026-08-05",
    mainMercari: 10_000,
    subMercari: 5_000,
    mainYahoo: 3_000,
    subYahoo: 2_000,
    otherSales: 1_000,
    collaboratorReward: 4_000,
  });
  state = addOrUpdateRecord(state, sale);
  assert.equal(saleTotal(sale), 21_000);
  const summary = monthlySummary(state, "2026-08");
  assert.equal(summary.salesTotal, 21_000);
  assert.equal(summary.rewardTotal, 4_000);
});

test("自費の外食は生活費、経費の外食は変動費、旧外食分類は生活費に集計する", () => {
  let state = createInitialState("2026-08");
  const expenses = [
    { amount: 1_000, category: "生活費", subcategory: "外食（自費）" },
    { amount: 2_000, category: "事業経費", subcategory: "外食（経費）" },
    { amount: 3_000, category: "生活費", subcategory: "会食・外食" },
  ];
  for (const [index, expense] of expenses.entries()) {
    state = addOrUpdateRecord(state, createRecord("expense", {
      date: `2026-08-0${index + 1}`,
      payeeContent: `外食${index + 1}`,
      description: `外食${index + 1}`,
      ...expense,
    }));
  }
  const summary = monthlySummary(state, "2026-08");
  assert.equal(summary.livingExpenses, 4_000);
  assert.equal(summary.variableExpenses, 2_000);
});

test("CSV同期向けマージは更新日時が新しい明細を優先する", () => {
  const state = {
    ...createInitialState("2026-08"),
    records: [createRecord("expense", { amount: 100 }, { id: "same", updatedAt: "2026-08-01T00:00:00.000Z" })],
  };
  const incoming = createRecord("expense", { amount: 200 }, {
    id: "same",
    updatedAt: "2026-08-02T00:00:00.000Z",
    revision: 1,
  });
  const merged = mergeRecords(state, [incoming]);
  assert.equal(merged.state.records[0].amount, 200);
  assert.equal(merged.result.updated, 1);
});

test("同じ管理ID・同じrevisionで内容が異なるCSVは競合として原子的に停止する", () => {
  const state = {
    ...createInitialState("2026-08"),
    records: [createRecord("expense", { amount: 100 }, { id: "same", revision: 2 })],
  };
  const incoming = createRecord("expense", { amount: 200 }, { id: "same", revision: 2 });
  const merged = mergeRecords(state, [incoming]);
  assert.equal(merged.result.aborted, true);
  assert.equal(merged.result.conflicts.length, 1);
  assert.equal(merged.state.records[0].amount, 100);
});

test("永久墓標は更新日時が新しい生データでも復活しない", () => {
  const state = {
    ...createInitialState("2026-08"),
    records: [createRecord("expense", {}, {
      id: "gone",
      purged: true,
      deletedAt: "2026-06-01T00:00:00.000Z",
      updatedAt: "2026-06-01T00:00:00.000Z",
    })],
  };
  const incoming = createRecord("expense", { description: "復活してはいけない", amount: 999 }, {
    id: "gone",
    updatedAt: "2030-01-01T00:00:00.000Z",
    revision: 9,
  });
  const merged = mergeRecords(state, [incoming]);
  assert.equal(merged.state.records[0].purged, true);
  assert.equal("description" in merged.state.records[0], false);
});

test("30日を超えたゴミ箱データは内容を消し墓標だけ残す", () => {
  const state = {
    ...createInitialState("2026-08"),
    records: [createRecord("expense", { description: "秘密", amount: 1_000 }, {
      id: "deleted",
      updatedAt: "2026-06-01T00:00:00.000Z",
      deletedAt: "2026-06-01T00:00:00.000Z",
    })],
  };
  const purged = purgeExpiredTrash(state, new Date("2026-08-05T00:00:00.000Z"));
  assert.equal(purged.records[0].purged, true);
  assert.equal("description" in purged.records[0], false);
});
