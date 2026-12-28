import assert from "node:assert/strict";
import { test } from "node:test";

import { numberIn } from "./number-in.ts";

test("a number is read whole, with the line end a file closes with", () => {
  assert.deepEqual(["12", "1766.25\n", " 7 ", "0"].map(numberIn), [12, 1766.25, 7, 0]);
});

test("a text that holds no number, or more than one, is NaN and never 0", () => {
  assert.deepEqual(["", "\n", "12 ms", "soon"].map(numberIn), [NaN, NaN, NaN, NaN]);
});
