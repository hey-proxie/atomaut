// @ts-check
/** module: the voice tests' temporary directories and fake helpers are removed after each test, by a hook the runner runs (HEY-236), and a directory that outlives its removal is reported (HEY-563) */
import assert from "node:assert/strict";
import { existsSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, test } from "node:test";

import { helperWorld, removeDirectories, shortDirectory } from "./fake-helper.ts";
import type { MadeFakes } from "./fake-helper.types.ts";

const made: MadeFakes = { directories: [], helper: null };

const removeForReal = (directory: string): void => { rmSync(directory, { recursive: true, force: true }); };

test("a helper world and a short directory exist while their test runs", () => {
  const world = helperWorld();
  world.helper.start();
  const short = shortDirectory("vhg-");
  made.directories.push(world.stateDir, short);
  made.helper = world.helper;
  assert.ok(existsSync(world.stateDir) && existsSync(short), "both directories exist during the test");
  assert.equal(world.helper.isRunning, true);
});

after(() => {
  assert.equal(made.directories.length, 2, "the test recorded both directories");
  assert.deepEqual(made.directories.filter((directory) => existsSync(directory)), [], "directories left behind after the test");
  assert.equal(made.helper?.isRunning, false, "the helper is still running after the test");
});

test("a directory still there after its removal is reported with what it holds, and the others are removed", () => {
  const [first, middle, last] = [shortDirectory("first-"), shortDirectory("middle-"), shortDirectory("last-")];
  writeFileSync(join(middle, "late-write"), "");
  const registry = new Set([first, middle, last]);
  assert.throws(
    () => removeDirectories(registry, (directory) => { if (directory !== middle) removeForReal(directory); }),
    (error: Error) => error.message === `fake-helper: could not remove 1 test directory: ${middle}: Error: still there after its removal, holding late-write`,
  );
  assert.deepEqual([existsSync(first), existsSync(last)], [false, false]);
  assert.deepEqual([...registry], [middle]);
  removeDirectories(registry);
  assert.deepEqual([existsSync(middle), registry.size], [false, 0]);
});

test("an empty directory left behind is reported too, and each one is counted", () => {
  const registry = new Set([shortDirectory("empty-"), shortDirectory("empty-")]);
  assert.throws(() => removeDirectories(registry, () => {}), /could not remove 2 test directories: .*still there after its removal, empty; .*still there after its removal, empty$/);
  assert.equal(registry.size, 2);
});

test("a directory that cannot be listed after its removal is reported with the error's code", () => {
  const directory = shortDirectory("file-");
  const registry = new Set([directory]);
  assert.throws(() => removeDirectories(registry, (path) => { removeForReal(path); writeFileSync(path, ""); }), /: ENOTDIR$/);
  assert.equal(registry.size, 1);
  removeForReal(directory);
});

test("a directory the test removed itself causes no error", () => {
  const directory = shortDirectory("gone-");
  removeForReal(directory);
  const registry = new Set([directory]);
  removeDirectories(registry);
  assert.equal(registry.size, 0);
});
