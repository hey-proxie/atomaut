/** HEY-671: a test that is skipped with no fault is named, not read as a missing test */
import assert from "node:assert/strict";
import { test } from "node:test";

import { assertLines, bareRepository, checked, faultsFile } from "./own-forms.e2e.test.support.ts";

/** Two tests: the first cannot tell `value` from its fault, and the second, which can, needs the file that `DATA` or `HOME` leads to. */
const TESTS = `import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { value } from "./value.mjs";
const download = process.env.DATA ?? join(process.env.HOME, "download");
test("runs", () => assert.ok(value > 0));
test("needs home", { skip: existsSync(download) ? false : "no download" }, () => assert.equal(value, 1));`;

/** The runner inside this one would report to it, and not in the spec form. */
const COMMAND = ["env", "-u", "NODE_TEST_CONTEXT"];
const NODE = [process.execPath, "--test", "a.test.mjs"];

const ROW = "| value.mjs:1 | two | NOT CAUGHT (1 test was skipped, also with no fault) |";

/** The `run` of break-check in `root` with `argv` prints the row and the line of the skipped test. */
async function assertSaysSkipped(root: string, argv: readonly string[], run: string): Promise<void> {
  const { code, report } = await checked(root, argv);
  assert.equal(code, 0, run);
  assertLines(report, ROW, "Skipped with no fault: needs home. A fault that only these would catch reads NOT CAUGHT.");
}

test("HEY-671: the row and the line name the skipped test, also from the journal, and with its path given it catches the fault", async () => {
  const faults = faultsFile([["two", "value.mjs", "= 1", "= 2"]]);
  const root = bareRepository({ "a.test.mjs": TESTS, "value.mjs": "export const value = 1;\n" }, { "faults.json": faults });
  const argv = ["--faults", "faults.json", "--", ...COMMAND, ...NODE];
  for (const run of ["first", "from the journal"]) await assertSaysSkipped(root, argv, run);
  const given = await checked(root, ["--faults", "faults.json", "--", ...COMMAND, `DATA=${process.execPath}`, ...NODE]);
  assertLines(given.report, "| value.mjs:1 | two | caught (exit 1) |");
});
