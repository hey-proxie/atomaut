// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- the directories are a test's own, and nothing is spawned
import { test } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, lstatSync, mkdirSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { temporaryDirectory } from "../temporary-fixture.ts";
import { openOwnDirectory } from "./set-aside.ts";

const OWN = process.getuid?.() ?? 0;
const modeOf = (path: string): number => lstatSync(path).mode & 0o777;

test("HEY-429: a directory of the user's gets its owner's permissions, and keeps the others", () => {
  const directory = join(temporaryDirectory("set-aside-"), "d");
  mkdirSync(directory);
  chmodSync(directory, 0o015);
  openOwnDirectory(directory, OWN);
  assert.equal(modeOf(directory), 0o715);
});

test("HEY-429: a symlink to a directory, and another user's directory, are left as they are", () => {
  const root = temporaryDirectory("set-aside-");
  const target = join(root, "target");
  mkdirSync(target);
  chmodSync(target, 0o500);
  symlinkSync(target, join(root, "link"));
  openOwnDirectory(join(root, "link"), OWN);
  openOwnDirectory(target, OWN + 1);
  assert.equal(modeOf(target), 0o500);
  chmodSync(target, 0o700);
});
