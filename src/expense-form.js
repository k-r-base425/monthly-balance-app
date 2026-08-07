// 支出フォームの「外食を選ぶ必要があるか」を、画面DOMに依存せず判定します。
// これにより、誤検知語を含む商品名でも利用者が通常分類を明示した時は保存できます。
export function canSaveDiningKeywordExpense({
  hasDiningKeyword,
  hasDiningChoice,
  keepsLegacyDining,
  hasManualRegularClassification,
  hasLearnedRegularClassification,
}) {
  if (!hasDiningKeyword) return true;
  return Boolean(
    hasDiningChoice
    || keepsLegacyDining
    || hasManualRegularClassification
    // learnedは、以前に利用者が明示した通常分類だけから作られる完全一致ルールです。
    || hasLearnedRegularClassification,
  );
}

// 自費・経費の外食は同じ支払先でも用途が変わるため、学習対象にしません。
// 通常分類は利用者が明示した場合だけ完全一致ルールとして残します。
export function shouldLearnExpenseClassification({
  hasManualRegularClassification,
  isDiningClassification,
}) {
  return Boolean(hasManualRegularClassification) && !isDiningClassification;
}
