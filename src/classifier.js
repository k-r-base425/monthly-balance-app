import {
  DINING_CLASSIFICATIONS,
  DINING_KEYWORDS,
  LEGACY_DINING_CLASSIFICATION,
  SYSTEM_CLASSIFICATION_RULES,
} from "./config.js";

export function normalizeDescription(value) {
  return String(value || "")
    .normalize("NFKC")
    .trim()
    .toLowerCase()
    .replace(/\s+/g, " ");
}

function includesKeyword(description, keyword) {
  return description.includes(normalizeDescription(keyword));
}

// 外食は内容から自費・経費を推測しません。支出画面の専用ボタンを押した時だけ
// 分類を決めるので、ここでは「手動選択が必要」という結果を返します。
export function hasDiningKeyword(description) {
  const normalized = normalizeDescription(description);
  return DINING_KEYWORDS.find((keyword) => includesKeyword(normalized, keyword)) || "";
}

export function isLegacyDiningClassification(category, subcategory) {
  return category === LEGACY_DINING_CLASSIFICATION.category
    && subcategory === LEGACY_DINING_CLASSIFICATION.subcategory;
}

export function diningChoiceForClassification(category, subcategory) {
  return Object.entries(DINING_CLASSIFICATIONS).find(([, classification]) => (
    classification.category === category && classification.subcategory === subcategory
  ))?.[0] || "";
}

export function classificationForDiningChoice(choice) {
  const classification = DINING_CLASSIFICATIONS[choice];
  return classification
    ? { category: classification.category, subcategory: classification.subcategory }
    : null;
}

export function isDiningClassification(category, subcategory) {
  return Boolean(diningChoiceForClassification(category, subcategory))
    || isLegacyDiningClassification(category, subcategory);
}

export function classifyExpense(description, userRules = []) {
  const normalized = normalizeDescription(description);
  if (!normalized) {
    return { category: "未分類", subcategory: "未分類", source: "empty", confidence: "low" };
  }

  // 利用者が修正して覚えさせた完全一致ルールを最優先します。
  // ただし、以前の外食ルールも含め、外食分類は毎回専用ボタンで選ぶため使いません。
  const learnedRule = userRules
    .filter((rule) => (
      !rule.deletedAt
      && !rule.purged
      && rule.type === "classification_rule"
      && !isDiningClassification(rule.category, rule.subcategory)
    ))
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
    .find((rule) => normalizeDescription(rule.keyword) === normalized);
  if (learnedRule) {
    return {
      category: learnedRule.category,
      subcategory: learnedRule.subcategory,
      source: "learned",
      confidence: "high",
    };
  }

  // 「ランチバッグ」「カフェイン錠」のように外食ではない商品名もあるため、
  // 利用者が以前に明示した通常分類の完全一致ルールは先に尊重します。
  const diningKeyword = hasDiningKeyword(normalized);
  if (diningKeyword) {
    return {
      category: "未分類",
      subcategory: "未分類",
      source: "manual-required",
      confidence: "low",
      matchedKeyword: diningKeyword,
    };
  }

  for (const rule of SYSTEM_CLASSIFICATION_RULES) {
    const match = rule.keywords.find((keyword) => includesKeyword(normalized, keyword));
    if (match) {
      return {
        category: rule.category,
        subcategory: rule.subcategory,
        source: "system",
        confidence: "medium",
        matchedKeyword: match,
      };
    }
  }

  return { category: "未分類", subcategory: "未分類", source: "unknown", confidence: "low" };
}
