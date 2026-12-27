/** HEY-489: a command that fails with no fault says nothing of any fault, and a command wins over a selector */
import assert from "node:assert/strict";
import { test } from "node:test";
import { assertLines, bareRepository, checked, faultsFile } from "./own-forms.e2e.test.support.ts";

test("HEY-489: an unbroken run that fails makes every fault NOT RUN and shows the end of what it printed, and no selector is asked", async () => {
  const root = bareRepository({
    "value.mjs": "export const value = 1;\n",
    "scripts/tests-reaching.ts": "throw new Error('the selector ran');\n",
    "faults.json": faultsFile([["two", "value.mjs", "1", "2"]]),
  });
  const { code, report } = await checked(root, ["--faults", "faults.json", "--", "node", "-e", "console.log('no network here'); process.exit(3)"]);
  assert.equal(code, 0);
  assertLines(report, "failed or ran no test; the last lines it printed:", "no network here",
    "| value.mjs:1 | two | NOT RUN: the unbroken run of the test command failed or ran no test |", "1 faults, 0 tried, 0 caught, 0 not caught, 1 not reached.");
});

test("HEY-489: where only the exit code is known, an unbroken run that exits 1, as a failing test does, makes every fault NOT RUN and none caught", async () => {
  const root = bareRepository({ "value.mjs": "export const value = 1;\n", "faults.json": faultsFile([["two", "value.mjs", "1", "2"]]) });
  const { report } = await checked(root, ["--faults", "faults.json", "--", "node", "-e", "console.log('one test fails already'); process.exit(1)"]);
  assertLines(report, "failed or ran no test; the last lines it printed:", "one test fails already",
    "| value.mjs:1 | two | NOT RUN: the unbroken run of the test command failed or ran no test |", "1 faults, 0 tried, 0 caught, 0 not caught, 1 not reached.");
});
