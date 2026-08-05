import test from "node:test";
import assert from "node:assert/strict";
import { isValidPin } from "../src/vault.js";

test("PINは数字4桁だけを受け付ける", () => {
  assert.equal(isValidPin("0123"), true);
  assert.equal(isValidPin("123"), false);
  assert.equal(isValidPin("12345"), false);
  assert.equal(isValidPin("12a4"), false);
  assert.equal(isValidPin("１２３４"), false);
});
