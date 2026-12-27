/** HEY-509: the real `ls` and `head` behind the lister, and the program's own default for it. */
import assert from "node:assert/strict";
import { existsSync, lstatSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { temporaryDirectory } from "../lib/temporary-fixture.ts";
import { DOOMED_PREFIX } from "./cache-root.ts";
import { folder, host, noPile, timer, UNUSED } from "./compile-cache.test.support.ts";
import type { Act } from "./index.types.ts";
import { listBatch } from "./inode-order.ts";
import type { ListedEntry } from "./inode-order.types.ts";

const NAMES = ["-rf", "two\nlines", " spaced ", ".hidden", "plain"];
const byName = (left: ListedEntry, right: ListedEntry) => Number(left.name > right.name) - Number(left.name < right.name);

test("the lister names every entry with its inode number and says which is a directory, and cuts at the limit", () => {
  const directory = temporaryDirectory("inode-order-");
  for (const name of NAMES) writeFileSync(join(directory, name), "x");
  mkdirSync(join(directory, "sub"));
  const expected = [...NAMES, "sub"].map((name) => ({ name, ino: lstatSync(join(directory, name)).ino, isDirectory: name === "sub" }));
  assert.deepEqual(listBatch(directory, 100).toSorted(byName), expected.toSorted(byName));
  assert.equal(listBatch(directory, 2).length, 2);
});

test("a folder that cannot be listed throws with what ls said", () => {
  assert.throws(() => listBatch(join(temporaryDirectory("inode-order-"), "gone"), 10), /ls could not list .*No such file/);
});

test("with no lister given, the program empties a set-aside folder through the real ls", () => {
  const at = host({ listBatch: undefined });
  noPile(at);
  const directory = folder(at.root, DOOMED_PREFIX + UNUSED, { entries: {} });
  for (const name of NAMES) writeFileSync(join(directory, name), "x");
  const lines = timer(at);
  assert.equal(existsSync(directory), false);
  assert.ok(lines.every((line) => !line.includes("not in inode order")), lines.join("\n"));
});

test("an ls that is not GNU's, which would read every file, is not used, and gnuls is taken before ls", () => {
  const bin = temporaryDirectory("inode-order-bin-");
  writeFileSync(join(bin, "gnuls"), "#!/bin/sh\necho 'ls (uutils coreutils) 0.10.0'\n", { mode: 0o755 });
  withFirstOnPath(bin, () => assert.throws(() => listBatch(bin, 10), /gnuls is not GNU ls/));
});

/** Runs `act` with `directory` searched before every other on `PATH`, which the lister's shell inherits. */
function withFirstOnPath(directory: string, act: Act): void {
  const before = process.env.PATH;
  runThenRestore(act, `${directory}:${before}`, before);
}

/** Runs `act` while `PATH` is `during`, and puts `after` back. */
function runThenRestore(act: Act, during: string, after: string | undefined): void {
  try {
    process.env.PATH = during;
    act();
  } finally {
    process.env.PATH = after;
  }
}
