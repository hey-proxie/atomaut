/** HEY-489: what a faults file may not name in a checkout: nothing is run then */
import assert from "node:assert/strict";
import { symlinkSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { written } from "./break-check.e2e.test.support.ts";
import { assertLines, bareRepository, checked, faultsFile } from "./own-forms.e2e.test.support.ts";

test("HEY-489: a path git ignores, one through a link and a faults file that is not there are refused with exit 2", async () => {
  const root = bareRepository({ ".gitignore": "secret.py\n", "value.py": "one = 1\n" });
  written(root, { "secret.py": "one = 1\n", "faults.json": faultsFile([["ignored", "secret.py", "1", "2"], ["linked", "link.py", "1", "2"]]) });
  symlinkSync(join(root, "value.py"), join(root, "link.py"));
  const { code, report } = await checked(root, ["--faults", "faults.json", "--", "false"]);
  assert.equal(code, 2);
  assertLines(report, 'fault "ignored": secret.py is ignored by git', 'fault "linked": link.py is a link');
  const missing = await checked(root, ["--faults", "none.json", "--", "false"]);
  assert.equal(missing.code, 2);
  assertLines(missing.report, "the faults file none.json cannot be read");
});

test("HEY-489: a file that is tracked and ignored is tracked in the copy too", async () => {
  const root = bareRepository({ "kept.log": "kept\n", "value.mjs": "export const value = 1;\n" });
  written(root, { ".gitignore": "*.log\n", "faults.json": faultsFile([["two", "value.mjs", "1", "2"]]) });
  const { report } = await checked(root, ["--faults", "faults.json", "--", "git", "ls-files", "--error-unmatch", "kept.log"]);
  assertLines(report, "1 faults, 1 tried, 0 caught, 1 not caught");
});
