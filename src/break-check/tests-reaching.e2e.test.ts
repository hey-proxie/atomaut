/** HEY-439: what this repository's selector says of a file, over a made-up checkout */
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";

import { testsReaching } from "../../scripts/check-changed/tests-reaching-program.ts";
import { fixtureGit } from "../lib/git/git-fixture.ts";

const root = mkdtempSync(join(tmpdir(), "tests-reaching-"));
after(() => rmSync(root, { recursive: true, force: true }));

test("HEY-439: each file's tests with how many imports lie between them, and a file outside the graph left out", () => {
  mkdirSync(join(root, "src"));
  const files: Record<string, string> = {
    "src/a.ts": "export const a = 1;\n",
    "src/b.ts": 'export { a } from "./a.ts";\n',
    "src/a.test.ts": 'import { a } from "./a.ts";\n',
    "src/far.test.ts": 'import { a } from "./b.ts";\n',
    "src/other.test.ts": "export {};\n",
    "outside.ts": "export const b = 1;\n",
  };
  for (const [path, text] of Object.entries(files)) writeFileSync(join(root, path), text);
  fixtureGit(root, "init", "--quiet");
  fixtureGit(root, "add", "--all");
  const answer = testsReaching(root, ["src/a.ts", "src/a.test.ts", "outside.ts"]);
  assert.deepEqual(answer.files, {
    "src/a.ts": [{ test: "src/a.test.ts", distance: 1 }, { test: "src/far.test.ts", distance: 2 }],
    "src/a.test.ts": [{ test: "src/a.test.ts", distance: 0 }],
  });
  assert.equal(answer.reportName, "A11Y_RSTEST_SUMMARY_FILE");
});
