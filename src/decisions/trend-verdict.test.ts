import assert from "node:assert/strict";
import { test } from "node:test";

import { verdictFor } from "./trend-verdict.ts";

test("verdictFor is decided by the declared direction alone: the same pair reads the opposite way for the opposite direction", () => {
  const previous = { status: "read", numbers: { x: 5 } };
  assert.equal(verdictFor({ better: "lower", previous, id: "x", current: 3 }), "better");
  assert.equal(verdictFor({ better: "higher", previous, id: "x", current: 3 }), "worse");
  assert.equal(verdictFor({ better: "lower", previous, id: "x", current: 5 }), "same");
  assert.equal(verdictFor({ better: "lower", previous, id: "x", current: 0 }), "better", "a real zero is a number");
});
