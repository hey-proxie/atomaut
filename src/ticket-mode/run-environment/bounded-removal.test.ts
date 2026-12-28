import assert from "node:assert/strict";
import { mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { Budget, isRemovedWithin } from "./bounded-removal.ts";

/** A new directory under `root` holding a folder with two files, and six files of its own, each name starting `prefix`. Nine entries in all, counting the folder. */
function treeIn(root: string, prefix: string): string {
  const directory = join(root, prefix);
  mkdirSync(join(directory, `${prefix}sub`), { recursive: true });
  for (const name of ["x", "y"]) writeFileSync(join(directory, `${prefix}sub`, name), "");
  for (let file = 0; file < 6; file += 1) writeFileSync(join(directory, `${prefix}${file}`), "");
  return directory;
}

test("A11-303: a pass removes no more entries than its budget, though a folder it emptied used the budget up part way through a batch", async () => {
  const root = temporaryDirectory("bounded-removal-");
  for (const prefix of ["a", "b", "c", "d", "e", "f", "g", "h"]) {
    for (let left = 1; left <= 9; left += 1) await assertRemovesWithin(treeIn(root, `${prefix}${left}-`), left);
  }
});

/** Removing `directory` on a budget of `left` removes at most `left` entries, and spends one for each it removes. */
async function assertRemovesWithin(directory: string, left: number): Promise<void> {
  const budget = new Budget(left);
  const removed = await isRemovedWithin(directory, (path) => path, budget) ? 10 : 9 - entriesUnder(directory);
  assert.ok(removed <= left, `${directory}: ${removed} entries removed on a budget of ${left}`);
  assert.equal(budget.left, left - removed, "each removal is spent from the budget");
}

/** How many entries are under `directory`, at any depth, `directory` itself not counted. */
function entriesUnder(directory: string): number {
  return readdirSync(directory, { withFileTypes: true }).reduce((count, entry) => count + 1 + (entry.isDirectory() ? entriesUnder(join(directory, entry.name)) : 0), 0);
}

test("A11-303: a budget that covers the tree removes it whole and says so", async () => {
  const directory = treeIn(temporaryDirectory("bounded-removal-"), "whole-");
  const budget = new Budget(10);
  assert.equal(await isRemovedWithin(directory, (path) => path, budget), true);
  assert.equal(budget.left, 0);
});
