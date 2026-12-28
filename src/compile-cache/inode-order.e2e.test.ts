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
import type { Variable } from "./inode-order.test.types.ts";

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

test("with no lister or line writer given, the program empties a set-aside folder through the real python3 and writes its progress", () => {
  const at = host({ listBatch: undefined, say: undefined });
  noPile(at);
  const directory = folder(at.root, DOOMED_PREFIX + UNUSED, { entries: {} });
  for (const name of NAMES) writeFileSync(join(directory, name), "x");
  const lines = timer(at);
  assert.equal(existsSync(directory), false);
  assert.ok(lines.every((line) => !line.includes("not in inode order") && !line.includes("progress could not be written")), lines.join("\n"));
});

test("where python3 is not found the listing throws", () => {
  const empty = temporaryDirectory("inode-order-bin-");
  withEnvironment({ name: "PATH", value: empty }, () => assert.throws(() => listBatch(empty, 10), /ENOENT/));
});

test("a listing of more than a megabyte is read whole", () => {
  const directory = temporaryDirectory("inode-order-");
  for (let i = 0; i < 6_000; i += 1) writeFileSync(join(directory, `${String(i).padStart(5, "0")}-${"x".repeat(200)}`), "");
  assert.equal(listBatch(directory, 10_000).length, 6_000);
});

test("what PYTHONPATH names is not run by the lister", () => {
  const directory = temporaryDirectory("inode-order-");
  writeFileSync(join(directory, "sitecustomize.py"), "print('not an entry')\n");
  withEnvironment({ name: "PYTHONPATH", value: directory }, () => assert.deepEqual(listBatch(directory, 10).map(({ name }) => name), ["sitecustomize.py"]));
});

/** Runs `act` while the environment variable `name`, which the lister's program inherits, is `value`, and puts it back. */
function withEnvironment({ name, value }: Variable, act: Act): void {
  runThenRestore(act, { name, value }, process.env[name]);
}

/** Runs `act` while `during` is set, and puts its variable back to `before`. */
function runThenRestore(act: Act, during: Variable, before: string | undefined): void {
  try {
    process.env[during.name] = during.value;
    act();
  } finally {
    restore(during.name, before);
  }
}

/** Sets the environment variable `name` back to `before`, which may be unset. */
function restore(name: string, before: string | undefined): void {
  if (before === undefined) Reflect.deleteProperty(process.env, name);
  else process.env[name] = before;
}
