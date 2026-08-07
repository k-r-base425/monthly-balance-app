import test from "node:test";
import assert from "node:assert/strict";
import {
  canSaveDiningKeywordExpense,
  shouldLearnExpenseClassification,
} from "../src/expense-form.js";

test("ランチ等は外食ボタンも通常分類の明示もなければ保存できない", () => {
  assert.equal(canSaveDiningKeywordExpense({
    hasDiningKeyword: true,
    hasDiningChoice: false,
    keepsLegacyDining: false,
    hasManualRegularClassification: false,
    hasLearnedRegularClassification: false,
  }), false);
});

test("ランチバッグ・カフェイン錠は通常分類を明示すれば外食ボタンなしで保存できる", () => {
  for (const description of ["Amazon ランチバッグ", "ドラッグストア カフェイン錠"]) {
    assert.equal(canSaveDiningKeywordExpense({
      hasDiningKeyword: true,
      hasDiningChoice: false,
      keepsLegacyDining: false,
      hasManualRegularClassification: true,
      hasLearnedRegularClassification: false,
    }), true, description);
  }
});

test("保存済みの通常分類は編集時に保持され、金額変更・内容追記でも外食選択を求めない", () => {
  for (const description of ["Amazon ランチバッグ", "Amazon ランチバッグ 大きめ", "ドラッグストア カフェイン錠"]) {
    assert.equal(canSaveDiningKeywordExpense({
      hasDiningKeyword: true,
      hasDiningChoice: false,
      keepsLegacyDining: false,
      // 編集開始時の保存済み通常分類を、明示済みとして渡す場合です。
      hasManualRegularClassification: true,
      hasLearnedRegularClassification: false,
    }), true, description);
  }
  assert.equal(shouldLearnExpenseClassification({
    // 保存済み分類の保持だけでは、内容追記で新ルールを増やしません。
    hasManualRegularClassification: false,
    isDiningClassification: false,
  }), false);
});

test("以前に明示した通常分類の完全一致提案は保存でき、外食分類は学習しない", () => {
  assert.equal(canSaveDiningKeywordExpense({
    hasDiningKeyword: true,
    hasDiningChoice: false,
    keepsLegacyDining: false,
    hasManualRegularClassification: false,
    hasLearnedRegularClassification: true,
  }), true);
  assert.equal(shouldLearnExpenseClassification({
    hasManualRegularClassification: true,
    isDiningClassification: false,
  }), true);
  assert.equal(shouldLearnExpenseClassification({
    hasManualRegularClassification: false,
    isDiningClassification: false,
  }), false);
  assert.equal(shouldLearnExpenseClassification({
    hasManualRegularClassification: true,
    isDiningClassification: true,
  }), false);
});
