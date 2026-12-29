/** HEY-575: a run with more faults than the checkout's limit tries a chosen set, and a second one takes the same from the journal */
import assert from "node:assert/strict";
import { test } from "node:test";

import { assertLines, bareRepository, checked } from "./own-forms.e2e.test.support.ts";

const manifest = (most: number): string => JSON.stringify({ atomaut: { breakCheckFaults: most } });
const VALUES = "export const one = 1;\nexport const two = 2;\n";
const MORE = "export const three = 3;\n";
/** Passes whatever the sources say, so every fault that is tried gets a row. */
const COMMAND = ["--", "node", "-e", ""];

const rows = (report: string): string[] => report.split("\n").filter((line) => line.startsWith("|"));

test("HEY-575: of more faults than the limit the run tries the set number, says so, and a second run takes the same", async () => {
  const root = bareRepository({ "package.json": manifest(2), "values.ts": "", "more.ts": "" }, { "values.ts": VALUES, "more.ts": MORE });
  const first = await checked(root, ["--base", "HEAD", ...COMMAND]);
  assert.equal(first.code, 0, first.report);
  assertLines(first.report, "can be made in 2 changed files. 2 were chosen", "3 faults, 2 chosen, 2 tried, 0 caught, 2 not caught, 0 not reached.");
  const second = await checked(root, ["--base", "HEAD", ...COMMAND]);
  assert.equal(rows(first.report).length, 4);
  assert.deepEqual(rows(second.report), rows(first.report));
  assert.doesNotMatch(second.report, /done, \d+ under way/, "no test ran");
});
