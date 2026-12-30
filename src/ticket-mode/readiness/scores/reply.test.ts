import assert from "node:assert/strict";
import { test } from "node:test";

import { scoreOf } from "./reply.ts";

test("A11-443: a score is a whole number from 0 to 100 with at most three one-line reasons, and a reply without one is none", () => {
  assert.deepEqual(scoreOf('```json\n{"score": 140.6, "reasons": ["a\\n b", 3, "c", "d", "e"]}\n```'), { score: 100, reasons: ["a b", "c", "d"] });
  assert.deepEqual(scoreOf('{"score": -4}'), { score: 0, reasons: [] });
  assert.equal(scoreOf('{"reasons": []}'), null);
  assert.equal(scoreOf("I cannot tell."), null);
});
