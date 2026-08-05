import test from "node:test";
import assert from "node:assert/strict";
import { remainingAutoLockMs, shouldAutoLock } from "../src/activity.js";

test("10分以上の実経過時間ならタブ復帰時に即ロックする", () => {
  const activeAt = 1_000;
  assert.equal(shouldAutoLock(activeAt, activeAt + 600_000), true);
  assert.equal(shouldAutoLock(activeAt, activeAt + 599_999), false);
  assert.equal(remainingAutoLockMs(activeAt, activeAt + 123_456), 476_544);
});

test("操作日時がないロック前の画面を自動ロック扱いにしない", () => {
  assert.equal(shouldAutoLock(0, 700_000), false);
  assert.equal(remainingAutoLockMs(0, 700_000), 600_000);
});
