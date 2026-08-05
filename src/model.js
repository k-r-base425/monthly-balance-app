import {
  APP_SCHEMA_VERSION,
  INITIAL_FIXED_COSTS,
  INITIAL_FIXED_SAVING,
  SALES_FIELDS,
  TRASH_RETENTION_MS,
} from "./config.js";

export function nowIso() {
  return new Date().toISOString();
}

export function localDateString(date = new Date()) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

export function monthFromDate(dateString) {
  return /^\d{4}-\d{2}/.test(dateString || "") ? dateString.slice(0, 7) : "";
}

export function currentMonthString(date = new Date()) {
  return localDateString(date).slice(0, 7);
}

export function createId(prefix = "record") {
  const randomId = globalThis.crypto?.randomUUID?.()
    ?? `${Date.now()}-${Math.random().toString(16).slice(2)}`;
  return `${prefix}-${randomId}`;
}

export function createRecord(type, payload = {}, options = {}) {
  const timestamp = options.updatedAt || nowIso();
  return {
    id: options.id || createId(type),
    type,
    createdAt: options.createdAt || timestamp,
    updatedAt: timestamp,
    deletedAt: options.deletedAt || "",
    purged: Boolean(options.purged),
    sourceDevice: options.sourceDevice || "",
    // revision は同じ管理IDを別端末で同時編集した時に、時刻だけでは判定
    // できない衝突を検出するための連番です。
    revision: Number.isInteger(options.revision) && options.revision >= 0 ? options.revision : 0,
    ...payload,
  };
}

export function createInitialState(startMonth = currentMonthString()) {
  const createdAt = nowIso();
  const deviceId = createId("device");
  // 初期値は全端末で同じID・古い更新日時にし、CSV取込時に端末側の初期値が
  // 利用者による新しい修正を上書きしないようにします。
  const baseEffectiveMonth = "0000-01";
  const baseUpdatedAt = "2000-01-01T00:00:00.000Z";
  const fixedCostRecords = INITIAL_FIXED_COSTS.map((item) => createRecord(
    "fixed_cost",
    {
      ...item,
      effectiveMonth: baseEffectiveMonth,
      valueType: item.valueType || "fixed",
    },
    { id: `fixed-${item.itemKey}-base`, updatedAt: baseUpdatedAt, sourceDevice: "system" },
  ));
  const fixedSavingRecord = createRecord(
    "fixed_saving",
    { ...INITIAL_FIXED_SAVING, effectiveMonth: baseEffectiveMonth, valueType: "fixed" },
    {
      id: `fixed-saving-${INITIAL_FIXED_SAVING.itemKey}-base`,
      updatedAt: baseUpdatedAt,
      sourceDevice: "system",
    },
  );

  return {
    schemaVersion: APP_SCHEMA_VERSION,
    createdAt,
    updatedAt: createdAt,
    deviceId,
    records: [...fixedCostRecords, fixedSavingRecord],
  };
}

export function normalizeState(value) {
  const base = value && typeof value === "object" ? value : {};
  return {
    schemaVersion: Number(base.schemaVersion) || APP_SCHEMA_VERSION,
    createdAt: base.createdAt || nowIso(),
    updatedAt: base.updatedAt || nowIso(),
    deviceId: base.deviceId || createId("device"),
    records: Array.isArray(base.records) ? base.records.filter(isRecordShape) : [],
  };
}

function isRecordShape(record) {
  return Boolean(
    record
    && typeof record === "object"
    && typeof record.id === "string"
    && record.id
    && typeof record.type === "string"
    && record.type
    && typeof record.updatedAt === "string"
    && record.updatedAt,
  );
}

export function amount(value) {
  if (typeof value === "number") return Number.isFinite(value) ? Math.round(value) : 0;
  const normalized = String(value ?? "").replace(/[¥￥,，\s]/g, "");
  const parsed = Number(normalized);
  return Number.isFinite(parsed) ? Math.max(0, Math.round(parsed)) : 0;
}

export function formatYen(value) {
  const numeric = typeof value === "number"
    ? (Number.isFinite(value) ? Math.round(value) : 0)
    : Number(String(value ?? "").replace(/[¥￥,，\s]/g, "")) || 0;
  return new Intl.NumberFormat("ja-JP", {
    style: "currency",
    currency: "JPY",
    maximumFractionDigits: 0,
  }).format(numeric);
}

export function recordsForMonth(state, month, type) {
  return state.records.filter((record) => {
    if (record.deletedAt || record.purged || (type && record.type !== type)) return false;
    const recordMonth = record.month || monthFromDate(record.date);
    return recordMonth === month;
  });
}

function latestEffectiveRecords(state, type, month) {
  const candidates = state.records.filter((record) => (
    record.type === type
    && !record.deletedAt
    && !record.purged
    && record.effectiveMonth
    && record.effectiveMonth <= month
  ));

  const latestByItem = new Map();
  for (const record of candidates) {
    const previous = latestByItem.get(record.itemKey);
    if (!previous
      || record.effectiveMonth > previous.effectiveMonth
      || (record.effectiveMonth === previous.effectiveMonth && record.updatedAt > previous.updatedAt)) {
      latestByItem.set(record.itemKey, record);
    }
  }
  return [...latestByItem.values()];
}

export function fixedCostBreakdown(state, month) {
  const baseCosts = latestEffectiveRecords(state, "fixed_cost", month);
  const overrides = state.records.filter((record) => (
    record.type === "fixed_override"
    && !record.deletedAt
    && !record.purged
    && record.month === month
  ));
  const overridesByItem = new Map(overrides.map((record) => [record.itemKey, record]));

  return baseCosts
    .map((record) => {
      const override = overridesByItem.get(record.itemKey);
      return override
        ? { ...record, amount: amount(override.amount), valueType: override.valueType || "actual", overrideId: override.id }
        : { ...record, amount: amount(record.amount) };
    })
    .sort((a, b) => a.label.localeCompare(b.label, "ja"));
}

export function fixedSavingForMonth(state, month) {
  const records = latestEffectiveRecords(state, "fixed_saving", month);
  return records.reduce((sum, record) => sum + amount(record.amount), 0);
}

export function spotSavingForMonth(state, month) {
  return recordsForMonth(state, month, "spot_saving")
    .reduce((sum, record) => sum + amount(record.amount), 0);
}

export function saleTotal(record) {
  return SALES_FIELDS.reduce((sum, field) => sum + amount(record[field.key]), 0);
}

export function monthlySummary(state, month) {
  const sales = recordsForMonth(state, month, "sale");
  const expenses = recordsForMonth(state, month, "expense");
  const salesTotal = sales.reduce((sum, record) => sum + saleTotal(record), 0);
  const rewardTotal = sales.reduce((sum, record) => sum + amount(record.collaboratorReward), 0);
  const fixedCosts = fixedCostBreakdown(state, month)
    .reduce((sum, record) => sum + amount(record.amount), 0);
  const fixedSaving = fixedSavingForMonth(state, month);
  const livingExpenses = expenses
    .filter((record) => record.category === "生活費")
    .reduce((sum, record) => sum + amount(record.amount), 0);
  const variableExpenses = expenses
    .filter((record) => record.category !== "生活費")
    .reduce((sum, record) => sum + amount(record.amount), 0);
  const spotSaving = spotSavingForMonth(state, month);
  const beforeSpotSaving = salesTotal
    - rewardTotal
    - fixedCosts
    - fixedSaving
    - variableExpenses
    - livingExpenses;

  return {
    salesTotal,
    rewardTotal,
    fixedCosts,
    fixedSaving,
    variableExpenses,
    livingExpenses,
    beforeSpotSaving,
    spotSaving,
    afterSpotSaving: beforeSpotSaving - spotSaving,
  };
}

export function addOrUpdateRecord(state, record) {
  const updatedAt = nowIso();
  const existing = state.records.find((item) => item.id === record.id);
  const nextRecord = {
    ...record,
    updatedAt,
    sourceDevice: state.deviceId,
    revision: existing ? (Number(existing.revision) || 0) + 1 : (Number(record.revision) || 0),
  };
  const index = state.records.findIndex((item) => item.id === nextRecord.id);
  const records = [...state.records];
  if (index >= 0) records[index] = nextRecord;
  else records.push(nextRecord);
  return { ...state, records, updatedAt };
}

export function softDeleteRecord(state, id) {
  const target = state.records.find((record) => record.id === id);
  if (!target) return state;
  return addOrUpdateRecord(state, { ...target, deletedAt: nowIso() });
}

export function restoreRecord(state, id) {
  const target = state.records.find((record) => record.id === id);
  if (!target || target.purged) return state;
  return addOrUpdateRecord(state, { ...target, deletedAt: "" });
}

export function purgeExpiredTrash(state, referenceDate = new Date()) {
  const cutoff = referenceDate.getTime() - TRASH_RETENTION_MS;
  let changed = false;
  const records = state.records.map((record) => {
    if (!record.deletedAt || record.purged || new Date(record.deletedAt).getTime() > cutoff) return record;
    changed = true;
    // 同期先で古い明細が復活しないよう、IDと削除日時だけは墓標として残します。
    return {
      id: record.id,
      type: record.type,
      createdAt: record.createdAt,
      updatedAt: record.updatedAt,
      deletedAt: record.deletedAt,
      purged: true,
      sourceDevice: record.sourceDevice,
      revision: Number(record.revision) || 0,
    };
  });
  return changed ? { ...state, records, updatedAt: nowIso() } : state;
}

export function trashRecords(state, referenceDate = new Date()) {
  const cutoff = referenceDate.getTime() - TRASH_RETENTION_MS;
  return state.records
    .filter((record) => (
      record.deletedAt
      && !record.purged
      && new Date(record.deletedAt).getTime() >= cutoff
    ))
    .sort((a, b) => b.deletedAt.localeCompare(a.deletedAt));
}

function normalizedRevision(record) {
  return Number.isInteger(Number(record.revision)) && Number(record.revision) >= 0
    ? Number(record.revision)
    : 0;
}

function comparableRecord(record) {
  const copy = { ...record, revision: normalizedRevision(record) };
  // updatedAt/sourceDevice は採用順位のための管理情報なので、これだけの差は
  // 同時編集の内容衝突には数えません。
  delete copy.updatedAt;
  delete copy.sourceDevice;
  // 同じ更新内容を別のJSONキー順で書き出しても競合にしないよう、安定順にします。
  return JSON.stringify(Object.keys(copy).sort().reduce((result, key) => {
    result[key] = copy[key];
    return result;
  }, {}));
}

/**
 * CSVからの明細を安全に取り込みます。
 *
 * 通常は updatedAt が新しい方を採用します。ただし同一ID・同じrevisionなのに
 * 内容が異なる場合は、時計ずれや同時編集と見なし、既存状態を一切変更せず
 * conflicts として返します。purged の永久墓標は常に優先し、どんな明細でも
 * 復活させません。
 */
export function mergeRecords(state, incomingRecords, { atomic = true } = {}) {
  const byId = new Map(state.records.map((record) => [record.id, record]));
  let added = 0;
  let updated = 0;
  let skipped = 0;
  const conflicts = [];

  for (const incoming of incomingRecords) {
    if (!isRecordShape(incoming)) {
      skipped += 1;
      continue;
    }
    const existing = byId.get(incoming.id);
    if (!existing) {
      byId.set(incoming.id, incoming);
      added += 1;
    } else if (existing.purged) {
      // 内容を失った永久墓標は、更新日時が新しくても必ず優先します。
      skipped += 1;
    } else if (incoming.purged) {
      byId.set(incoming.id, incoming);
      updated += 1;
    } else if (
      normalizedRevision(existing) === normalizedRevision(incoming)
      && comparableRecord(existing) !== comparableRecord(incoming)
    ) {
      conflicts.push({
        id: incoming.id,
        type: incoming.type,
        revision: normalizedRevision(incoming),
        existingUpdatedAt: existing.updatedAt,
        incomingUpdatedAt: incoming.updatedAt,
      });
    } else if (incoming.updatedAt > existing.updatedAt) {
      byId.set(incoming.id, incoming);
      updated += 1;
    } else {
      skipped += 1;
    }
  }

  if (atomic && conflicts.length) {
    return {
      state,
      result: { added: 0, updated: 0, skipped, conflicts, aborted: true },
    };
  }

  return {
    state: purgeExpiredTrash({ ...state, records: [...byId.values()], updatedAt: nowIso() }),
    result: { added, updated, skipped, conflicts, aborted: false },
  };
}
