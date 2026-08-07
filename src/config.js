// アプリ全体で共通利用する設定値です。
export const APP_NAME = "月次収支";
// CSVの形式はv2です。v1のCSVは取込側だけで互換読み込みします。
export const APP_SCHEMA_VERSION = 2;
export const AUTO_LOCK_MS = 10 * 60 * 1000;
export const TRASH_RETENTION_MS = 30 * 24 * 60 * 60 * 1000;
export const PBKDF2_ITERATIONS = 250_000;

export const SALES_FIELDS = [
  { key: "mainMercari", label: "メインメルカリ" },
  { key: "subMercari", label: "サブメルカリ" },
  { key: "mainYahoo", label: "メインヤフー" },
  { key: "subYahoo", label: "サブヤフー" },
  { key: "otherSales", label: "その他売上" },
];

// 車税金・車検積立は固定費ではなく、固定積立として別集計します。
export const INITIAL_FIXED_COSTS = [
  { itemKey: "docomo", label: "docomo", amount: 2_973 },
  { itemKey: "apasuku", label: "アパスク", amount: 16_500 },
  { itemKey: "car-insurance", label: "車保険", amount: 10_790 },
  { itemKey: "chatgpt", label: "ChatGPT", amount: 16_800 },
  { itemKey: "rakuten-hikari", label: "楽天ひかり", amount: 4_180 },
  {
    itemKey: "toho-gas",
    label: "電気・ガス（東邦ガス）",
    amount: 13_134,
    valueType: "estimate",
  },
  { itemKey: "mac-mini", label: "mac mini", amount: 8_950 },
  { itemKey: "car-payment", label: "車", amount: 31_700 },
  { itemKey: "doyukai", label: "同友会", amount: 6_000 },
  { itemKey: "rent-parking", label: "家賃・駐車場", amount: 103_000 },
  { itemKey: "mobile", label: "モバイル", amount: 1_081 },
  { itemKey: "music", label: "音楽", amount: 1_080 },
  { itemKey: "drabo", label: "Drabo", amount: 3_481 },
  { itemKey: "icloud", label: "iCloud", amount: 540 },
];

export const INITIAL_FIXED_SAVING = {
  itemKey: "car-tax-inspection-saving",
  label: "車 税金・車検 積立",
  amount: 12_000,
};

export const EXPENSE_CATEGORIES = {
  "仕入れ": ["アパスク", "外仕入れ", "ネット仕入れ"],
  "事業経費": ["備品・消耗品", "車・交通費", "その他事業経費"],
  "生活費": ["食費", "日用品", "雑費"],
  "未分類": ["未分類"],
};

// 外食は仕事用か自費かを内容だけでは決められません。通常のプルダウンには
// 入れず、支出画面の専用ボタンからだけ選べる分類として定義します。
export const DINING_CLASSIFICATIONS = {
  personal: { category: "生活費", subcategory: "外食（自費）", label: "自費の外食" },
  business: { category: "事業経費", subcategory: "外食（経費）", label: "経費の外食" },
};

// v1までに保存されていた会食・外食は、取込・表示・集計の互換用です。
// 既存明細を勝手に書き換えないため、新しい専用ボタンの選択肢にはしません。
export const LEGACY_DINING_CLASSIFICATION = {
  category: "生活費",
  subcategory: "会食・外食",
};

export const DINING_KEYWORDS = [
  "外食", "ランチ", "カフェ", "喫茶", "レストラン", "居酒屋", "会食",
];

// 最初から使える控えめな自動分類ルールです。
// Amazonは購入内容がないと判断できないため、Amazon単体では分類しません。
export const SYSTEM_CLASSIFICATION_RULES = [
  { keywords: ["アパスク"], category: "仕入れ", subcategory: "アパスク" },
  { keywords: ["外仕入れ"], category: "仕入れ", subcategory: "外仕入れ" },
  { keywords: ["ネット仕入れ"], category: "仕入れ", subcategory: "ネット仕入れ" },
  {
    keywords: ["ガソリン", "eneos", "エネオス", "出光", "高速", "etc", "駐車", "パーキング", "洗車", "オイル交換"],
    category: "事業経費",
    subcategory: "車・交通費",
  },
  {
    keywords: ["コピー用紙", "プリンター", "インク", "usb", "ケーブル", "文房具", "事務用品", "備品", "消耗品"],
    category: "事業経費",
    subcategory: "備品・消耗品",
  },
  {
    keywords: ["スーパー", "食料", "食品", "弁当", "コンビニ"],
    category: "生活費",
    subcategory: "食費",
  },
  {
    keywords: ["洗剤", "ティッシュ", "トイレットペーパー", "シャンプー", "石けん", "石鹸", "日用品"],
    category: "生活費",
    subcategory: "日用品",
  },
  {
    keywords: ["美容院", "理容", "床屋"],
    category: "生活費",
    subcategory: "雑費",
  },
];
