/** HEY-489: what the exit code and output of a command say, where it writes no report */
import assert from "node:assert/strict";
import { test } from "node:test";

import { present } from "../../lib/present.ts";
import type { CommandEnd } from "../index/verdict.types.ts";
import { hasRanLine, reportOfExit } from "./output-verdict.ts";

const statusesOf = (end: CommandEnd): string[] => present(reportOfExit(end).tests, "the test list of the exit report").map(({ status }) => status);
/** The statuses of a command that ended with `code` and `output`, of a runner that is not known. */
const statuses = (code: number | null, output: string): string[] => statusesOf({ code, output, hasRanLine: false });
const unittest = (code: number, output: string): string[] => statusesOf({ code, output, hasRanLine: true });

test("HEY-489: exit 0 is a pass and another a fail", () => {
  assert.deepEqual(statuses(0, ""), ["pass"]);
  assert.deepEqual(statuses(1, "boom"), ["fail"]);
  assert.deepEqual(unittest(1, "Ran 3 tests in 0.1s\n\nFAILED (failures=1, skipped=2)\n"), ["fail"]);
});

test("HEY-489: a module that does not load, no tests, only skipped tests and a killed run are never a catch or a pass", () => {
  assert.deepEqual(statuses(1, "ImportError: Failed to import test module: test_a"), []);
  assert.deepEqual(statuses(1, "E\nERROR: test_a (unittest.loader._FailedTest.test_a)\nRan 1 test in 0.0s\n"), []);
  assert.deepEqual(unittest(5, "Ran 0 tests in 0.000s\n\nNO TESTS RAN\n"), []);
  assert.deepEqual(unittest(0, "Ran 2 tests in 0.000s\n\nOK (skipped=2)\n"), []);
  assert.deepEqual(unittest(1, "Traceback: NameError"), []);
  assert.deepEqual(statuses(2, "____ ERROR collecting test_a.py ____"), []);
  assert.deepEqual(statuses(2, "!!! Interrupted: 1 error during collection !!!"), []);
  assert.deepEqual(statuses(5, "==== no tests ran in 0.01s ===="), []);
  assert.deepEqual(statuses(137, ""), []);
  assert.deepEqual(statuses(null, ""), []);
});

test("HEY-489: unittest is told by its count line", () => {
  assert.equal(hasRanLine("Ran 1 test in 0.001s\n"), true);
  assert.equal(hasRanLine("1 passed"), false);
});
