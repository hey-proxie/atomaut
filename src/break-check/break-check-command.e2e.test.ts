/** HEY-489: `break-check` given the test command, in a repository that has no selector */
import assert from "node:assert/strict";
import { test } from "node:test";

import { assertLines, bareRepository, checked } from "./own-forms.e2e.test.support.ts";

const BASE = { "app/check.mjs": `import { isSmall } from "./size.ts";\nif (!isSmall(1) || isSmall(9) || process.env.ATOMAUT_BUDGET_JOBS !== "1") process.exit(1);\n`, "app/size.ts": "export const isSmall = (n: number): boolean => true;\n" };
const CHANGED = { "app/size.ts": "export const isSmall = (n: number): boolean => n < 5;\n", "app/tool.py": "x = 1\n" };
/** The jobs break-check itself was given: the command exits 1 unless its run is told of one, or it would take the whole share again. */
const SHARE_OF_BREAK_CHECK = "4";

test("HEY-489: without a selector the command is named, and with `-- <command>` it runs in the folder it was given in", async () => {
  const root = bareRepository(BASE, CHANGED);
  const refused = await checked(root, ["--base", "HEAD"]);
  assert.equal(refused.code, 2);
  assertLines(refused.report, "atomaut break-check -- <test command>");
  process.env.ATOMAUT_BUDGET_JOBS = SHARE_OF_BREAK_CHECK;
  const { code, report } = await checked(`${root}/app`, ["--base", "HEAD", "--", "node", "check.mjs"]);
  assert.equal(code, 0);
  assertLines(report, "No fault is made from these changed sources, only from TypeScript: app/tool.py.", "its exit code decides",
    "| app/size.ts:1 | move the limit: `<` to `<=` in `n < 5` | NOT CAUGHT |", "break-check: 1 of 3 done, 1 under way, 1 left", "3 faults, 3 tried, 1 caught, 2 not caught, 0 not reached.");
});
