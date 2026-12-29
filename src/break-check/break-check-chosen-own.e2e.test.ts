/** HEY-575: the limit holds for the worker's own faults too, and a setting that is no number of faults is refused */
import assert from "node:assert/strict";
import { test } from "node:test";

import { assertLines, bareRepository, checked, faultsFile } from "./own-forms.e2e.test.support.ts";

const manifest = (most: number): string => JSON.stringify({ atomaut: { breakCheckFaults: most } });
const VALUES = "export const one = 1;\nexport const two = 2;\n";
/** Passes whatever the sources say, so every fault that is tried gets a row. */
const COMMAND = ["--", "node", "-e", ""];

test("HEY-575: a faults file over the limit is limited too, and names those it did not choose", async () => {
  const faults = faultsFile([["first", "values.ts", "= 1", "= 9"], ["second", "values.ts", "= 2", "= 9"]]);
  const root = bareRepository({ "package.json": manifest(1), "values.ts": VALUES }, { "faults.json": faults });
  const { report } = await checked(root, ["--faults", "faults.json", ...COMMAND]);
  assertLines(report, "2 faults are in the faults file, in 1 file. 1 was chosen", "| values.ts:2 | second | NOT CAUGHT |", "| values.ts:1 | first | not chosen |", "2 faults, 1 chosen, 1 tried");
});

test("HEY-575: a limit that is no number of faults is exit 2 and names the key", async () => {
  const root = bareRepository({ "package.json": manifest(0), "values.ts": "" }, { "values.ts": VALUES });
  const { code, report } = await checked(root, ["--base", "HEAD", ...COMMAND]);
  assert.equal(code, 2);
  assertLines(report, "`atomaut.breakCheckFaults` in the checkout's package.json is 0");
});
