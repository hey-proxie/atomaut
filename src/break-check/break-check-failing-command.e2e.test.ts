/** HEY-505: a command that fails with no fault ends the check, and a command wins over a selector (HEY-489) */
import assert from "node:assert/strict";
import { test } from "node:test";

import { bareRepository, checked, faultsFile } from "./own-forms.e2e.test.support.ts";

const UNUSABLE = "break-check: no fault was tried: the unbroken run of the test command failed or ran no test.";

/** The `ended` check exited 3, its report starts with its reason and what was `printed`, and it counts no fault. */
const assertNothingTried = (ended: Awaited<ReturnType<typeof checked>>, printed: string): void => {
  const { code, report } = ended;
  assert.equal(code, 3);
  assert.ok(report.startsWith(`${UNUSABLE}\nThe last lines it printed:\n\n\`\`\`\n${printed}\n\`\`\``), report);
  assert.doesNotMatch(report, /\| |\d+ faults|NOT RUN/);
};

test("HEY-505: a command that cannot run ends the check with exit 3 and its reason first, counts no fault, and no selector is asked", async () => {
  const root = bareRepository({
    "value.mjs": "export const value = 1;\n",
    "scripts/tests-reaching.ts": "throw new Error('the selector ran');\n",
    "faults.json": faultsFile([["two", "value.mjs", "1", "2"]]),
  });
  assertNothingTried(await checked(root, ["--faults", "faults.json", "--", "node", "-e", "console.log('no network here'); process.exit(3)"]), "no network here");
});

test("HEY-505: where only the exit code is known, a command that exits 1, as a failing test does, ends the check the same way", async () => {
  const root = bareRepository({ "value.mjs": "export const value = 1;\n", "faults.json": faultsFile([["two", "value.mjs", "1", "2"]]) });
  assertNothingTried(await checked(root, ["--faults", "faults.json", "--", "node", "-e", "console.log('one test fails already'); process.exit(1)"]), "one test fails already");
});
