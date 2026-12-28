import assert from "node:assert/strict";
import { test } from "node:test";

import { finalRefusal, isFinalRefusal } from "./final-refusal.ts";

const marked = (final: unknown) => Object.assign(new Error("x"), { final });

test("HEY-180: only an Error whose final is true is a final refusal", () => {
  assert.equal(isFinalRefusal(marked(true)), true);
  assert.equal(isFinalRefusal(finalRefusal("x")), true);
  assert.equal(isFinalRefusal(new Error("x")), false);
  assert.equal(isFinalRefusal(marked(false)), false);
  assert.equal(isFinalRefusal(marked("true")), false);
  assert.equal(isFinalRefusal({ final: true, message: "x" }), false);
  assert.equal(isFinalRefusal("final"), false);
  assert.equal(isFinalRefusal(null), false);
});

test("HEY-180: finalRefusal keeps its message", () => {
  assert.equal(finalRefusal("no code").message, "no code");
});
