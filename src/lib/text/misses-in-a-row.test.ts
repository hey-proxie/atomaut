import assert from "node:assert/strict";
import { test } from "node:test";

import { countMiss, forgetMisses } from "./misses-in-a-row.ts";
import type { Misses } from "./misses-in-a-row.types.ts";

const WORDS = { first: "not read", again: "fails" };

test("HEY-442: the first miss is information, the second an error that says it is the second, and later ones say nothing", () => {
  const misses: Misses = new Map();
  assert.deepEqual([1, 2, 3].map(() => countMiss(misses, "a", WORDS)), [{ isFirst: true, line: "not read level=info" }, { isFirst: false, line: "fails (2 times in a row)" }, { isFirst: false, line: null }]);
});

test("HEY-442: names are counted apart, and one that answered misses for the first time again", () => {
  const misses: Misses = new Map();
  countMiss(misses, "a", WORDS);
  assert.equal(countMiss(misses, "b", WORDS).isFirst, true);
  forgetMisses(misses, "a");
  assert.equal(countMiss(misses, "a", WORDS).isFirst, true);
  assert.equal(countMiss(misses, "b", WORDS).isFirst, false);
});
