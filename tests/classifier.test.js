import test from "node:test";
import assert from "node:assert/strict";
import {
  classificationForDiningChoice,
  classifyExpense,
  diningChoiceForClassification,
  isDiningClassification,
} from "../src/classifier.js";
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

test("ランチ・カフェ・会食は自動分類せず、外食ボタンの手動選択を求める", () => {
  const result = classifyExpense("取引先とのランチ");
  assert.deepEqual([result.category, result.subcategory], ["未分類", "未分類"]);
  assert.equal(result.source, "manual-required");
  assert.equal(result.matchedKeyword, "ランチ");
});

test("外食の専用ボタンは新分類へ対応し、通常分類とは区別する", () => {
  assert.deepEqual(classificationForDiningChoice("personal"), { category: "生活費", subcategory: "外食（自費）" });
  assert.deepEqual(classificationForDiningChoice("business"), { category: "事業経費", subcategory: "外食（経費）" });
  assert.equal(classificationForDiningChoice(""), null);
  assert.equal(diningChoiceForClassification("生活費", "外食（自費）"), "personal");
  assert.equal(diningChoiceForClassification("事業経費", "外食（経費）"), "business");
  assert.equal(isDiningClassification("生活費", "会食・外食"), true);
});

test("新旧の外食学習ルールは、外食語がない内容にも自動適用しない", () => {
  const legacyRule = createRecord("classification_rule", {
    keyword: "青山店",
    category: "生活費",
    subcategory: "会食・外食",
  });
  const newRule = createRecord("classification_rule", {
    keyword: "渋谷店",
    category: "事業経費",
    subcategory: "外食（経費）",
  });
  assert.equal(classifyExpense("青山店", [legacyRule]).source, "unknown");
  assert.equal(classifyExpense("渋谷店", [newRule]).source, "unknown");
});

test("明示した通常分類の完全一致ルールは、ランチバッグ等の誤検知語より優先する", () => {
  const lunchBagRule = createRecord("classification_rule", {
    keyword: "Amazon ランチバッグ",
    category: "生活費",
    subcategory: "日用品",
  });
  const caffeineRule = createRecord("classification_rule", {
    keyword: "ドラッグストア カフェイン錠",
    category: "事業経費",
    subcategory: "備品・消耗品",
  });
  const lunchBag = classifyExpense("Amazon ランチバッグ", [lunchBagRule]);
  const caffeine = classifyExpense("ドラッグストア カフェイン錠", [caffeineRule]);
  assert.deepEqual([lunchBag.source, lunchBag.category, lunchBag.subcategory], ["learned", "生活費", "日用品"]);
  assert.deepEqual([caffeine.source, caffeine.category, caffeine.subcategory], ["learned", "事業経費", "備品・消耗品"]);
});
