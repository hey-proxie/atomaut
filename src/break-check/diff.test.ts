/** HEY-439: the changed lines of a diff */
import assert from "node:assert/strict";
import { test } from "node:test";

import { changedFilesOf, wholeFileHunk } from "./diff.ts";

const DIFF = [
  "diff --git a/src/a.ts b/src/a.ts",
  "--- a/src/a.ts",
  "+++ b/src/a.ts",
  "@@ -3 +3,2 @@ context",
  "-old line",
  "+new line",
  "+--- a/not-a-header",
  "@@ -9,2 +10,0 @@",
  "-gone",
  "diff --git a/src/shorter.ts b/src/shorter.ts",
  "--- a/src/shorter.ts",
  "+++ b/src/shorter.ts",
  "@@ -4 +3,0 @@",
  "-gone",
  "diff --git a/src/b.ts b/src/c.ts",
  "similarity index 100%",
  "rename from src/b.ts",
  "rename to src/c.ts",
  "diff --git a/src/new.ts b/src/new.ts",
  "--- /dev/null",
  "+++ b/src/new.ts",
  "@@ -0,0 +1 @@",
  "+x",
].join("\n");

test("HEY-439: each file has the lines its hunks add, with what stood there; a file only moved, and a hunk that only removes, have none", () => {
  assert.deepEqual(changedFilesOf(DIFF), [
    { path: "src/a.ts", oldPath: "src/a.ts", hunks: [{ from: 3, to: 4, removed: "old line\n" }] },
    { path: "src/new.ts", oldPath: null, hunks: [{ from: 1, to: 1, removed: "" }] },
  ]);
  assert.deepEqual(wholeFileHunk("a\nb"), { from: 1, to: 2, removed: "" });
});
