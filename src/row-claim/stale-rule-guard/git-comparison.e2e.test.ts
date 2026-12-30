/** Tests of `git-comparison.ts`. */
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import { workTreeOf } from "./git-comparison.ts";

test("#3041: a directory that is not a git work tree is CANNOT ASK by name, not a Node error", () => {
  const directory = mkdtempSync(join(tmpdir(), "a11y-not-a-tree-"));
  try {
    assert.equal(workTreeOf(directory), null);
  } finally { rmSync(directory, { recursive: true, force: true }); }
});
