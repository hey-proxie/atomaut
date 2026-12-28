/** HEY-489: with `--report` the command's own report is compared test by test; a second run takes over what the first settled */
import assert from "node:assert/strict";
import { test } from "node:test";

import { assertLines, bareRepository, checked, faultsFile } from "./own-forms.e2e.test.support.ts";

/** Two tests, one of which fails whatever the value is, and reports of the copy's own paths. */
const RUNNER = `import { writeFileSync } from "node:fs";
import { value } from "./value.mjs";
const test = (fullName, status) => ({ testPath: process.cwd() + "/runner.mjs", fullName, status });
writeFileSync(process.env.REPORT, JSON.stringify({ tests: [test("holds", value === 1 ? "pass" : "fail"), test("broken", "fail")] }));
process.exit(1);`;

test("HEY-489: a test that passed and fails is a catch, one that already failed is left out, and a settled fault is not tried again", async () => {
  const faults = faultsFile([["two", "value.mjs", "1", "2"], ["spelled out", "value.mjs", "= 1", "= 0 + 1"]]);
  const root = bareRepository({ "runner.mjs": RUNNER, "value.mjs": "export const value = 1;\n" }, { "faults.json": faults });
  const argv = ["--faults", "faults.json", "--report", "REPORT", "--", "node", "runner.mjs"];
  const first = await checked(root, argv);
  assertLines(first.report, "Left out, failing with no fault: runner.mjs > broken", "| value.mjs:1 | two | caught |", "| value.mjs:1 | spelled out | NOT CAUGHT |", "2 faults, 2 tried, 1 caught, 1 not caught");
  const second = await checked(root, argv);
  assert.equal(second.code, 0);
  assertLines(second.report, "| value.mjs:1 | two | caught |", "| value.mjs:1 | spelled out | NOT CAUGHT |");
  assert.doesNotMatch(second.report, /done, \d+ under way|Left out/, "no test ran");
});
