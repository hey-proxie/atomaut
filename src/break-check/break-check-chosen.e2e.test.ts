/** HEY-575: a run with more faults than the checkout's limit tries a chosen set, and a second one takes the same from the journal */
import assert from "node:assert/strict";
import { test } from "node:test";

import { assertLines, bareRepository, checked } from "./own-forms.e2e.test.support.ts";

const manifest = (most: number): string => JSON.stringify({ atomaut: { breakCheckFaults: most } });
/** Four faults on 4 lines. */
const MORE = "export const a = 1;\nexport const b = 2;\nexport const c = 3;\nexport const d = 4;\n";
/** Four faults on 34 lines. */
const VALUES = `${MORE}${"// a line\n".repeat(30)}`;
/** Passes whatever the sources say, so every fault that is tried gets a row. */
const COMMAND = ["--", "node", "-e", ""];

const rows = (report: string): string[] => report.split("\n").filter((line) => line.startsWith("|"));

test("HEY-575: of more faults than the limit the run tries the set number, says so, and a second run takes the same", async () => {
  const root = bareRepository({ "package.json": manifest(4), "values.ts": "", "more.ts": "" }, { "values.ts": VALUES, "more.ts": MORE });
  const first = await checked(root, ["--base", "HEAD", ...COMMAND]);
  assert.equal(first.code, 0, first.report);
  const said = ["can be made in 2 changed files. 4 were chosen", "8 faults, 4 chosen, 4 tried, 0 caught, 4 not caught, 0 not reached."];
  assertLines(first.report, ...said);
  const ofValues = rows(first.report).filter((row) => row.startsWith("| values.ts:"));
  assert.equal(ofValues.length, 3, "the file with more changed lines has the larger part");
  const second = await checked(root, ["--base", "HEAD", ...COMMAND]);
  assert.equal(rows(first.report).length, 6);
  assert.deepEqual(rows(second.report), rows(first.report));
  assertLines(second.report, ...said);
  assert.doesNotMatch(second.report, /done, \d+ under way/, "no test ran");
});
