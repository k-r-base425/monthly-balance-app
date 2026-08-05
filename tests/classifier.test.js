import test from "node:test";
import assert from "node:assert/strict";
import { classifyExpense } from "../src/classifier.js";
import { createRecord } from "../src/model.js";

test("Amazonは内容がなければ未分類にする", () => {
  assert.equal(classifyExpense("Amazon").category, "未分類");
});

test("Amazonの商品内容を使って日用品へ分類する", () => {
  const result = classifyExpense("Amazon 洗剤");
  assert.deepEqual([result.category, result.subcategory], ["生活費", "日用品"]);
});

test("手動修正から作った完全一致ルールを優先する", () => {
  const rule = createRecord("classification_rule", {
    keyword: "Amazon 特殊商品",
    category: "事業経費",
    subcategory: "備品・消耗品",
  });
  const result = classifyExpense("Amazon 特殊商品", [rule]);
  assert.equal(result.source, "learned");
  assert.equal(result.subcategory, "備品・消耗品");
});
