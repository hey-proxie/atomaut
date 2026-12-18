import { test } from "node:test";
import assert from "node:assert/strict";
import { finalRefusal, isFinalRefusal } from "./final-refusal.ts";

test("HEY-180: only an Error whose final is true is a final refusal", () => {
  assert.equal(isFinalRefusal(Object.assign(new Error("x"), { final: true })), true);
  assert.equal(isFinalRefusal(finalRefusal("x")), true);
  assert.equal(isFinalRefusal(new Error("x")), false);
  assert.equal(isFinalRefusal(Object.assign(new Error("x"), { final: false })), false);
  assert.equal(isFinalRefusal(Object.assign(new Error("x"), { final: "true" })), false);
  assert.equal(isFinalRefusal({ final: true, message: "x" }), false);
  assert.equal(isFinalRefusal("final"), false);
  assert.equal(isFinalRefusal(null), false);
});

test("HEY-180: finalRefusal keeps its message", () => {
  assert.equal(finalRefusal("no code").message, "no code");
});
