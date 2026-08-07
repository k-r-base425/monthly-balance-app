import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { EXPENSE_CATEGORIES } from "../src/config.js";

test("支出画面は外食の専用ボタン、選択状態、解除と入力中の選択保持を実装する", async () => {
  const source = await readFile(new URL("../app.js", import.meta.url), "utf8");
  assert.match(source, /自費の外食/);
  assert.match(source, /経費の外食/);
  assert.match(source, /data-dining-choice/);
  assert.match(source, /aria-pressed/);
  assert.match(source, /function toggleDiningChoice/);
  assert.match(source, /form\.elements\.diningChoice\.value === choice \? "" : choice/);
  assert.match(source, /if \(form\.elements\.diningChoice\.value\) \{/);
  assert.match(source, /ランチ・カフェ・会食などの外食は/);
});

test("通常プルダウンから旧会食・外食を新規選択できず、旧明細だけ互換optionで保つ", async () => {
  const source = await readFile(new URL("../app.js", import.meta.url), "utf8");
  assert.equal(EXPENSE_CATEGORIES["生活費"].includes("会食・外食"), false);
  assert.match(source, /const legacyOption = isLegacyDiningClassification\(category, selected\)/);
  assert.match(source, /保存済みの値を保てる選択済みoption/);
  assert.match(source, /<option value=.*selected>生活費 \/ 外食（自費）<\/option>/);
});

test("明示した通常分類は入力後も保持し、外食ボタンでその上書きを解除する", async () => {
  const source = await readFile(new URL("../app.js", import.meta.url), "utf8");
  assert.match(source, /const regularClassificationState = record/);
  assert.match(source, /\? "existing"/);
  assert.match(source, /name="manualRegularClassification" value="\$\{regularClassificationState\}"/);
  assert.match(source, /form\.elements\.manualRegularClassification\.value !== "false"/);
  assert.match(source, /form\.elements\.manualRegularClassification\.value = "false"/);
  assert.match(source, /form\.elements\.manualRegularClassification\.value = "true"/);
  assert.match(source, /hasManualRegularClassification: form\.elements\.manualRegularClassification\.value === "true"/);
  assert.match(source, /canSaveDiningKeywordExpense/);
  assert.match(source, /shouldLearnExpenseClassification/);
});
