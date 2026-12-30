// @ts-check
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import { readPrimaryDrift } from "../../update-primary/primary-drift.ts";

/** `git` as it answers for a primary with odd dirty names: NUL-separated when its `commandArguments` hold `-z`, else quoted and escaped by line. */
const fakeRun = (commandArguments: string[]): string => {
  if (commandArguments[0] === "rev-parse") return "sha\n";
  if (commandArguments[0] === "rev-list") return "0\n";
  return commandArguments.includes("-z")
    ? " M a file.ts\0 M café.ts\0R  new name.ts\0old name.ts\0"
    : ' M "a file.ts"\n M "caf\\303\\251.ts"\nR  "old name.ts" -> "new name.ts"\n';
};

test("HEY-376: the primary's dirty paths are the real names of the files, a rename's new one", () => {
  const root = mkdtempSync(join(tmpdir(), "hey-376-"));
  try {
    mkdirSync(join(root, ".git"));
    assert.deepEqual(readPrimaryDrift(root, fakeRun)?.dirty, ["a file.ts", "café.ts", "new name.ts"]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
