// @ts-check
/** module: the voice tests' temporary directories and fake helpers are removed after each test, by a hook the runner runs (HEY-236) */
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { after, test } from "node:test";

import { helperWorld, shortDirectory } from "./fake-helper.ts";
import type { MadeFakes } from "./fake-helper.types.ts";

const made: MadeFakes = { directories: [], helper: null };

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
