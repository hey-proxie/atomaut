/** HEY-509: the real `python3` behind the lister, and the program's own default for it. */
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

test("a folder that cannot be listed throws with what python3 said", () => {
  assert.throws(() => listBatch(join(temporaryDirectory("inode-order-"), "gone"), 10), /python3 could not list .*No such file/);
});

test("with no lister given, the program empties a set-aside folder through the real python3", () => {
  const at = host({ listBatch: undefined });
  noPile(at);
  const directory = folder(at.root, DOOMED_PREFIX + UNUSED, { entries: {} });
  for (const name of NAMES) writeFileSync(join(directory, name), "x");
  const lines = timer(at);
  assert.equal(existsSync(directory), false);
  assert.ok(lines.every((line) => !line.includes("not in inode order")), lines.join("\n"));
});

test("where python3 is not found the listing throws", () => {
  const empty = temporaryDirectory("inode-order-bin-");
  withOnlyPath(empty, () => assert.throws(() => listBatch(empty, 10), /ENOENT/));
});

test("a listing of more than a megabyte is read whole", () => {
  const directory = temporaryDirectory("inode-order-");
  for (let i = 0; i < 6_000; i += 1) writeFileSync(join(directory, `${String(i).padStart(5, "0")}-${"x".repeat(200)}`), "");
  assert.equal(listBatch(directory, 10_000).length, 6_000);
});

test("what PYTHONPATH names is not run by the lister", () => {
  const directory = temporaryDirectory("inode-order-");
  writeFileSync(join(directory, "sitecustomize.py"), "print('not an entry')\n");
  const before = process.env.PYTHONPATH;
  process.env.PYTHONPATH = directory;
  assert.deepEqual(listBatch(directory, 10).map(({ name }) => name), ["sitecustomize.py"]);
  restorePythonPath(before);
});

/** Puts `PYTHONPATH` back to `before`. */
function restorePythonPath(before: string | undefined): void {
  if (before === undefined) delete process.env.PYTHONPATH;
  else process.env.PYTHONPATH = before;
}

/** Runs `act` with `directory` as the whole `PATH`, where the lister's program is looked for. */
function withOnlyPath(directory: string, act: Act): void {
  runThenRestore(act, directory, process.env.PATH);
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
