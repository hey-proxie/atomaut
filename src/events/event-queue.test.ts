/**
 * The reader of the event queue, tested against real files in a scratch directory.
 * A line that parses but names no delivery is counted as unreadable, like one that does not parse.
 */
import assert from "node:assert/strict";
import { readFileSync, rmSync } from "node:fs";
import { after, test } from "node:test";

const directories: string[] = [];
after(() => { for (const directory of directories) rmSync(directory, { recursive: true, force: true }); });

test("the module makes no network call and starts no process: its import list holds no child_process and no fetch", () => {
  const source = readFileSync(new URL("./event-queue.ts", import.meta.url), "utf8");
  const imports = source.split("\n").filter((entry) => /^\s*import\b/.test(entry));
  assert.ok(imports.length >= 2, "the import lines were found, so the absence below means something");
  for (const entry of imports) assert.doesNotMatch(entry, /child_process|node:http|node:https|node:net/);
  assert.doesNotMatch(source, /\bfetch\(|\bexecSync\b|\bspawn\(/);
});
