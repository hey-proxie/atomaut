/** A directory that outlives its removal is reported by `removeAll`, stays registered, and goes on a later removal. */
import assert from "node:assert/strict";
import { existsSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { removeAll, temporaryDirectory } from "./temporary-fixture.ts";

const removeForReal = (directory: string): void => { rmSync(directory, { recursive: true, force: true }); };

test("a directory still there after its removal is reported with what it holds, and the others are removed", () => {
  const [first, middle, last] = [temporaryDirectory("first-"), temporaryDirectory("middle-"), temporaryDirectory("last-")];
  writeFileSync(join(middle, "late-write"), "");
  const made = new Set([first, middle, last]);
  assert.throws(
    () => removeAll(made, (directory) => { if (directory !== middle) removeForReal(directory); }),
    (error: Error) => error.message === `temporary-fixture: could not remove 1 test directory: ${middle}: Error: still there after its removal, holding late-write`,
  );
  assert.deepEqual([existsSync(first), existsSync(last)], [false, false]);
  assert.deepEqual([...made], [middle]);
  removeAll(made);
  assert.deepEqual([existsSync(middle), made.size], [false, 0]);
});

test("an empty directory left behind is reported too", () => {
  const made = new Set([temporaryDirectory("empty-")]);
  assert.throws(() => removeAll(made, () => {}), /still there after its removal, empty$/);
  assert.equal(made.size, 1);
});

test("a remover that does its work causes no error", () => {
  const made = new Set([temporaryDirectory("removed-")]);
  removeAll(made, removeForReal);
  assert.equal(made.size, 0);
});

test("a directory the test removed itself causes no error", () => {
  const directory = temporaryDirectory("gone-");
  removeForReal(directory);
  const made = new Set([directory]);
  removeAll(made);
  assert.equal(made.size, 0);
});
