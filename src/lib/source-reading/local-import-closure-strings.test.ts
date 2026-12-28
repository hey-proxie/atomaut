/**
 * HEY-88: the walk that follows relative imports sees the code after a comment marker inside a string, still follows nothing a real comment holds, and the copy's exported
 * `stripComments` stays the toolchain's regex. The two readers of the walk that reach `gh` are in `blank-comments-gh-readers.test.ts`.
 */
import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";

import { importedNamesFor, localImports, stripComments } from "../local-import-closure.ts";
import { afterGlobString, tree } from "./blank-comments-fixtures.ts";
import type { EntryAndReached } from "./local-import-closure-strings.types.ts";

/** Spelled in two halves, so no scan of this file reads it as its own import. */
const importReached = ["import { reached } fr", "om \"./reached.ts\";"].join("");

function entryAfterGlobString(): EntryAndReached {
  const root = tree({ "reached.ts": "", "entry.ts": afterGlobString(importReached) });
  return { entry: join(root, "entry.ts"), reached: join(root, "reached.ts") };
}

test("the walk follows an import written after a /* in a string", () => {
  const { entry, reached } = entryAfterGlobString();
  assert.deepEqual(localImports(entry), [reached]);
});

test("the walk names the bound names of an import written after a /* in a string", () => {
  const { entry, reached } = entryAfterGlobString();
  assert.deepEqual(importedNamesFor(entry, reached), ["reached"]);
});

test("the walk follows no import that a comment holds", () => {
  const importGhost = importReached.replaceAll("reached", "ghost");
  const root = tree({ "ghost.ts": "", "entry.ts": `/* ${importGhost} */\n// ${importGhost}\n` });
  assert.deepEqual(localImports(join(root, "entry.ts")), []);
  assert.deepEqual(importedNamesFor(join(root, "entry.ts"), join(root, "ghost.ts")), []);
});

test("the copy's exported stripComments still blanks from a /* in a string, as the toolchain's does", () => {
  assert.equal(stripComments('"/*" code */'), `"${" ".repeat(11)}`);
});
