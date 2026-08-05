import { AUTO_LOCK_MS } from "./config.js";

// タブ凍結や端末スリープ後の復帰時も同じ判断を使える、テスト可能な純関数です。
export function shouldAutoLock(lastActivityAt, now = Date.now(), timeout = AUTO_LOCK_MS) {
  if (!Number.isFinite(lastActivityAt) || lastActivityAt <= 0) return false;
  return now - lastActivityAt >= timeout;
}

export function remainingAutoLockMs(lastActivityAt, now = Date.now(), timeout = AUTO_LOCK_MS) {
  if (!Number.isFinite(lastActivityAt) || lastActivityAt <= 0) return timeout;
  return Math.max(0, timeout - (now - lastActivityAt));
}
