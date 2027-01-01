import assert from "node:assert/strict";
import { test } from "node:test";

import { calibrateOptions } from "./command.ts";

test("a calibration has no builder: --live and the words of a builder are refused", () => {
  for (const words of [["--live"], ["--fake", "true"], ["--max-usd", "1"]]) assert.throws(() => calibrateOptions(words, {}), /Unknown option/);
});

test("the words of a calibration, with jobs held to the budget's cores", () => {
  assert.deepEqual(calibrateOptions([], {}), { cases: [], jobs: 1, isAgain: false, out: null });
  assert.deepEqual(calibrateOptions(["--case", "A-1", "--case", "A-2", "--again", "--jobs", "9", "--out", "/x"], { ATOMAUT_BUDGET_JOBS: "4" }), { cases: ["A-1", "A-2"], jobs: 4, isAgain: true, out: "/x" });
});
