/** HEY-489: what the exit code and output of a command say, where it writes no report */
import assert from "node:assert/strict";
import { test } from "node:test";
import { styleText } from "node:util";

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

const reportOf = (output: string, code = 0) => reportOfExit({ code, output, hasRanLine: false });
/** Colours though the output is no terminal. */
const PAINTED = { validateStream: false };
const unittestReport = (output: string) => reportOfExit({ code: 0, output, hasRanLine: true });
const skip = (testPath: string, fullName: string) => ({ testPath, fullName, status: "skip" });
const whole = { testPath: "the test command", fullName: "exit code", status: "pass" };

const SPEC = "✔ runs (4.19ms)\n﹣ needs home (0.06ms) # no download\n  ﹣ plain (1ms) # x (0.05ms) # SKIP\n✔ later (0.05ms) # TODO\nℹ pass 1\nℹ fail 0\nℹ skipped 2\nℹ todo 1\n";
const TAP = "ok 2 - needs home # SKIP no download\n# pass 1\n# fail 0\n# skipped 2\n# todo 1\n";
const RSTEST = " Test Files 1 passed | 5 skipped (6)\n      Tests 1 passed | 2 skipped | 1 todo (4)\n";
const MARKDOWN = '"failedTests": 0,\n"passedTests": 1,\n"skippedTests": 2,\n"todoTests": 1\n\n### Passed\n\n- a.test.ts :: runs\n\n### Skipped\n\n- a.test.ts :: needs home\n- a.test.ts :: group > inner\n\n### Todo\n\n- a.test.ts :: later\n';
const coloured = (output: string): string => output.replaceAll(/\d+ \w+/g, (words) => styleText("yellow", words, PAINTED));

test("HEY-671: the skipped tests of node's spec form are named, with and without colour", () => {
  const named = { tests: [whole, skip("", "needs home"), skip("", "plain (1ms) # x")] };
  assert.deepEqual(reportOf(SPEC), named);
  assert.deepEqual(reportOf(SPEC.replaceAll("﹣", () => styleText("gray", "﹣", PAINTED))), named);
});

test("HEY-671: the skipped tests of TAP and rstest's default form are counted, not the files or the todos", () => {
  for (const output of [TAP, RSTEST, coloured(RSTEST)]) assert.deepEqual(reportOf(output), { tests: [whole], unnamedSkipped: 2 }, output);
});

test("HEY-671: the skipped tests of rstest's Markdown form are named by file and title", () => {
  assert.deepEqual(reportOf(MARKDOWN), { tests: [whole, skip("a.test.ts", "needs home"), skip("a.test.ts", "group > inner")] });
});

test("HEY-671: exit 0 with every test skipped is no pass, and several summaries are added up", () => {
  const all = ["ℹ pass 0\nℹ fail 0\nℹ skipped 1\n", "      Tests 2 skipped (2)\n", '"passedTests": 0,\n"failedTests": 0,\n"skippedTests": 1\n'];
  for (const output of all) assert.deepEqual(reportOf(output), { tests: [], isAllSkipped: true }, output);
  assert.deepEqual(reportOf(`${all[0]}${RSTEST}`).tests?.[0], whole);
  assert.deepEqual(reportOf(all[0], 1).tests?.[0], { ...whole, status: "fail" });
  assert.deepEqual(unittestReport("Ran 2 tests in 0.000s\n\nOK (skipped=2)\n"), { tests: [], isAllSkipped: true });
  assert.deepEqual(unittestReport("Ran 3 tests in 0.1s\n\nOK (skipped=2)\n"), { tests: [whole], unnamedSkipped: 2 });
});

test("HEY-671: the output of a runner that is not known says that nothing could be counted", () => {
  assert.deepEqual(reportOf("5 passed"), { tests: [whole], isUncounted: true });
});

test("HEY-671: a skipped suite of node's is named, though its summary counts no skipped test", () => {
  assert.deepEqual(reportOf("﹣ browser (0.1ms) # no browser\nℹ pass 1\nℹ fail 0\nℹ skipped 0\n"), { tests: [whole, skip("", "browser")] });
});

test("HEY-671: a run of no tests at all is not one in which every test was skipped", () => {
  assert.deepEqual(unittestReport("Ran 0 tests in 0.000s\n"), { tests: [], isAllSkipped: false });
  assert.deepEqual(reportOf("ℹ pass 0\nℹ fail 0\nℹ skipped 0\n"), { tests: [whole] });
});
