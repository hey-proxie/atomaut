/** HEY-489: what a journal is named by changes with any change to what was copied */
import assert from "node:assert/strict";
import { symlinkSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { temporaryDirectory } from "../lib/temporary-fixture.ts";
import { written } from "./break-check.e2e.test.support.ts";
import { treeOfCopy } from "./copies/copies.ts";

test("HEY-489: a changed file, a new one and a moved link change the hash, and the copy's repository and packages do not", async () => {
  const copy = temporaryDirectory("tree-");
  written(copy, { "a/settings.py": "1" });
  const first = await treeOfCopy(copy);
  written(copy, { ".git/index": "x", "a/node_modules/dep.js": "x" });
  assert.equal(await treeOfCopy(copy), first);
  written(copy, { "a/settings.py": "2" });
  const changed = await treeOfCopy(copy);
  assert.notEqual(changed, first);
  symlinkSync("settings.py", join(copy, "a/link"));
  assert.notEqual(await treeOfCopy(copy), changed);
});
