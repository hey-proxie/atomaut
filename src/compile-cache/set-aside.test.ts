// @ts-check
/**
 * HEY-390: a used version's folder whose index has grown too large is set aside. Like the other compile-cache cases, every one runs over a temporary cache folder and atomaut home.
 * @module
 */
import assert from "node:assert/strict";
import { mkdirSync, opendirSync, readdirSync, renameSync, rmdirSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { test } from "node:test";

import { DOOMED_PREFIX } from "./cache-root.ts";
import { runCommand } from "./command-program.ts";
import { aged, DAY, folder, host, noPile, NOW, status, timer, UNUSED, USED } from "./compile-cache.test.support.ts";
import type { RenameUnderfoot } from "./set-aside.test.types.ts";
import { statusPath } from "./status.ts";

const LIMIT = 64_000_000;
/** An index of `bytes` for the folder of the used version, and an ordinary one for every other: no test can make a large one. */
const indexOfUsed = (bytes: number) => (path: string) => (basename(path) === USED ? bytes : 4096);
const DOOMED_USED = DOOMED_PREFIX + USED;

test("HEY-390: a used version's folder whose index is over 64 MB is set aside, emptied and removed in one pass, young entries included", () => {
  const at = host({ indexBytes: indexOfUsed(LIMIT + 1) });
  noPile(at);
  folder(at.root, USED, { entries: { old: 30, young: 1 } });
  const lines = timer(at);
  assert.deepEqual(readdirSync(at.root), []);
  assert.equal(status(at).removed.entries, 2);
  assert.deepEqual(status(at).lastSetAside, { folder: USED, at: new Date(NOW).toISOString(), indexBytes: LIMIT + 1 });
  assert.ok(lines.includes(`  ${USED}: set aside, its index was 64 MB`), lines.join("\n"));
  assert.ok(lines.includes(`  ${DOOMED_USED}: being emptied, 2 entries: 2 removed, 0 waiting`), lines.join("\n"));
});

test("HEY-390: at exactly 64 MB of index only the old entries go, and the folder keeps its name", () => {
  const at = host({ indexBytes: indexOfUsed(LIMIT) });
  noPile(at);
  const directory = folder(at.root, USED, { entries: { old: 30, young: 1 } });
  timer(at);
  assert.deepEqual(readdirSync(directory), ["young"]);
  assert.equal(status(at).lastSetAside, undefined);
});

test("HEY-390: a folder is not set aside while a doomed one of its name is still there, and is aged meanwhile", () => {
  const at = host({ indexBytes: indexOfUsed(LIMIT + 1) });
  noPile(at);
  mkdirSync(join(folder(at.root, DOOMED_USED, { entries: {} }), "sub"));
  const directory = folder(at.root, USED, { entries: { old: 30, young: 1 } });
  const lines = timer(at);
  assert.deepEqual(readdirSync(directory), ["young"]);
  assert.equal(status(at).lastSetAside, undefined);
  assert.ok(lines.includes(`  ${USED} has an index of 64 MB, over the limit, and was not set aside: ${DOOMED_USED} is still there and is emptied first`), lines.join("\n"));
});

test("HEY-390: a doomed folder that the pass finishes first does not hold the used one back", () => {
  const at = host({ indexBytes: indexOfUsed(LIMIT + 1) });
  noPile(at);
  folder(at.root, DOOMED_USED, { entries: { a: 1 } });
  folder(at.root, USED, { entries: { young: 1 } });
  timer(at);
  assert.deepEqual(readdirSync(at.root), []);
  assert.equal(status(at).lastSetAside.folder, USED);
});

test("HEY-390: a folder from before the first run waits for the permission to be set aside, and its expired entries newer than that run still go", () => {
  const at = host({ indexBytes: indexOfUsed(LIMIT + 1) });
  const directory = folder(at.root, USED, { entries: { "old-pile": 30 } });
  runCommand([], at.deps);
  const later = { ...at, deps: { ...at.deps, now: () => NOW + 20 * DAY } };
  aged(join(directory, "newer"), -1);
  const lines = timer(later);
  assert.deepEqual(readdirSync(directory), ["old-pile"]);
  assert.deepEqual([status(at).waiting.entries, status(at).lastSetAside], [1, undefined]);
  assert.ok(lines.some((line) => line.endsWith("waits for: atomaut prune-compile-cache --allow-clearing")), lines.join("\n"));

  runCommand(["--allow-clearing"], later.deps);
  timer(later);
  assert.deepEqual(readdirSync(at.root), []);
  assert.equal(status(at).lastSetAside.folder, USED);
});

test("HEY-390: when the rename fails the folder keeps its name, its old entries still go, and the run says why", () => {
  const at = host({ indexBytes: indexOfUsed(LIMIT + 1) });
  noPile(at);
  writeFileSync(join(at.root, DOOMED_USED), "in the way");
  const directory = folder(at.root, USED, { entries: { old: 30, young: 1 } });
  const lines = timer(at);
  assert.deepEqual(readdirSync(directory), ["young"]);
  assert.equal(status(at).lastSetAside, undefined);
  assert.ok(lines.some((line) => line.includes("was not set aside: ENOTDIR")), lines.join("\n"));
});

test("HEY-390: what was set aside is in the status before anything is removed, and later runs keep it", () => {
  const seen: unknown[] = [];
  const at = host({
    indexBytes: indexOfUsed(LIMIT + 1),
    openDir: (path) => {
      if (basename(path) === DOOMED_USED) seen.push([readdirSync(path).length, status(at).lastSetAside?.folder]);
      return opendirSync(path);
    },
  });
  noPile(at);
  folder(at.root, USED, { entries: { a: 1 } });
  timer(at);
  assert.deepEqual(seen, [[1, USED]]);
  const kept = status(at).lastSetAside;
  timer({ ...at, deps: { ...at.deps, now: () => NOW + 2 * DAY } });
  assert.deepEqual(status(at).lastSetAside, kept);
  runCommand([], at.deps);
  runCommand(["--allow-clearing"], at.deps);
  assert.deepEqual(status(at).lastSetAside, kept);
});

test("HEY-390: a listing sets nothing aside, and says so", () => {
  const at = host({ indexBytes: indexOfUsed(LIMIT + 1) });
  noPile(at);
  const directory = folder(at.root, USED, { entries: { a: 1 } });
  const lines = runCommand([], at.deps);
  assert.deepEqual(readdirSync(directory), ["a"]);
  assert.equal(status(at).lastSetAside, undefined);
  assert.ok(lines.some((line) => line.endsWith("was not set aside: a listing renames nothing")), lines.join("\n"));
});

test("HEY-390: with no size given, the folder's own is what is compared with the limit", () => {
  const at = host();
  noPile(at);
  const directory = folder(at.root, USED, { entries: { young: 1 } });
  timer(at);
  assert.deepEqual(readdirSync(directory), ["young"]);
});

test("HEY-390: a listing says what would keep a folder from being set aside, and not only that it renames nothing", () => {
  const at = host({ indexBytes: indexOfUsed(LIMIT + 1) });
  folder(at.root, USED, { entries: { a: 1 } });
  const lines = runCommand([], at.deps);
  assert.ok(lines.some((line) => line.endsWith("waits for: atomaut prune-compile-cache --allow-clearing")), lines.join("\n"));
});

test("HEY-390: a listing whose folder the timer sets aside before it is opened finishes, and calls its figures at least", () => {
  assertCutShortByRename({ madeAgain: false });
});

test("HEY-390: a listing calls its figures at least when Node has already made the set-aside folder again", () => {
  assertCutShortByRename({ madeAgain: true });
});

test("HEY-390: a listing whose unused folder the timer renames as it is opened finishes, and calls its figures at least", () => {
  const unused = (path: string) => {
    if (basename(path) === UNUSED) renameSync(path, join(path, "..", DOOMED_PREFIX + UNUSED));
    return opendirSync(path);
  };
  const at = host({ openDir: unused });
  noPile(at);
  folder(at.root, UNUSED, { entries: { a: 1 } });
  const lines = runCommand([], at.deps);
  assert.equal(status(at).complete, false);
  assert.ok(lines.includes(`  ${UNUSED} was renamed while it was read: the figures are at least`), lines.join("\n"));
});

/** A listing during which the used folder is renamed as it is opened, and `madeAgain` under its old name or not. */
function assertCutShortByRename({ madeAgain }: RenameUnderfoot): void {
  const at = host({ openDir: (path) => opendirSync(renamedUnderfoot(path, { madeAgain })) });
  noPile(at);
  folder(at.root, USED, { entries: { a: 1 } });
  const lines = runCommand([], at.deps);
  assert.equal(status(at).complete, false);
  assert.ok(lines.includes(`  ${USED} was renamed while it was read: the figures are at least`), lines.join("\n"));
}

/** `path`, after renaming it as the timer would when it is the used folder; `madeAgain` says whether Node has made it anew by then. */
function renamedUnderfoot(path: string, { madeAgain }: RenameUnderfoot): string {
  if (basename(path) !== USED) return path;
  renameSync(path, join(path, "..", DOOMED_USED));
  if (madeAgain) mkdirSync(path);
  return path;
}

test("HEY-390: a status that cannot be written at the rename does not stop the folder being emptied", () => {
  const home = { blocker: "" };
  const at = host({
    indexBytes: (path) => {
      if (basename(path) === USED) mkdirSync(home.blocker, { recursive: true });
      return indexOfUsed(LIMIT + 1)(path);
    },
    openDir: (path) => {
      if (basename(path) === DOOMED_USED) rmdirSync(home.blocker);
      return opendirSync(path);
    },
  });
  home.blocker = `${statusPath({}, at.home)}.${process.pid}.tmp`;
  noPile(at);
  folder(at.root, USED, { entries: { a: 1 } });
  const lines = timer(at);
  assert.deepEqual(readdirSync(at.root), []);
  assert.ok(lines.some((line) => line.includes("was set aside, but the status could not say so: EISDIR")), lines.join("\n"));
});
