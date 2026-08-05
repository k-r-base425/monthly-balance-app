import { SYSTEM_CLASSIFICATION_RULES } from "./config.js";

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

export function classifyExpense(description, userRules = []) {
  const normalized = normalizeDescription(description);
  if (!normalized) {
    return { category: "未分類", subcategory: "未分類", source: "empty", confidence: "low" };
  }

  // 利用者が修正して覚えさせた完全一致ルールを最優先します。
  const learnedRule = userRules
    .filter((rule) => !rule.deletedAt && !rule.purged && rule.type === "classification_rule")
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
