import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

test("Service Workerはv3キャッシュでactivityモジュールを先読みし、HTMLをモジュール要求へ返さない", async () => {
  const source = await readFile(new URL("../service-worker.js", import.meta.url), "utf8");
  assert.match(source, /monthly-balance-static-v3/);
  assert.match(source, /"\.\/src\/activity\.js"/);
  assert.match(source, /"\.\/src\/expense-form\.js"/);
  assert.match(source, /event\.request\.mode === "navigate"/);
  assert.doesNotMatch(source, /catch\s*\(\)\s*=>\s*caches\.match\("\.\/index\.html"\)/);
});
