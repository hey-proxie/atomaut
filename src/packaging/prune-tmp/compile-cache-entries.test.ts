/**
 * HEY-664: the bound on Node's compile cache under the tmp root. Every root is a fixture's, with the fixture's clock; the real `/tmp` is never read.
 */
import { cliFamilies, formatAppliedReport, formatDryRunReport, fresh, HOUR_MS, NOW, run } from "./janitor-fixture.ts";

import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdirSync, rmSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

const ME = process.getuid?.() ?? 0;
const versionName = (uid: number): string => `v24.24.0-x64-0a1b2c3d-${uid}`;

function entry(folder: string, name: string, hoursOld = 25): string {
  const path = join(folder, name);
  writeFileSync(path, "x");
  age(path, hoursOld);
  return path;
}

function age(path: string, hoursOld: number): void {
  const when = new Date(NOW - hoursOld * HOUR_MS);
  utimesSync(path, when, when);
}

/** A tmp root, named for `label`, holding a compile cache with one version folder of this user. */
function cache(label: string) {
  const root = fresh(label);
  const folder = join(root, "node-compile-cache", versionName(ME));
  mkdirSync(folder, { recursive: true });
  return { root, folder };
}

const sweep = (root: string, dependencies: Parameters<typeof run>[1] = {}) => run(root, { families: ["compile-cache"], ...dependencies });

test("HEY-664: an entry written over 24 hours ago goes and a younger one stays, in a folder written a minute ago", () => {
  const { root, folder } = cache("cc-age");
  const old = entry(folder, "0000aaaa");
  const atTheWindow = entry(folder, "0000bbbb", 24);
  const young = entry(folder, "0000cccc", 23);
  age(folder, 1 / 60);
  const report = sweep(root);
  assert.equal(existsSync(old), false);
  assert.ok(existsSync(atTheWindow), "exactly 24 hours is not over it");
  assert.ok(existsSync(young));
  assert.deepEqual(report.compileCache, { dryRun: false, read: 3, removed: 1, failed: [] });
  assert.ok(existsSync(folder), "the folder itself stays");
});

/** Far enough ahead that every path a case made is old, a link too, whose own mtime is the real clock's. */
const pastEveryWrite = (): number => Date.now() + 99 * HOUR_MS;

test("HEY-664: another user's version folder, an unknown name, a nested directory and a link are all left", () => {
  const { root, folder } = cache("cc-left");
  const shared = join(root, "node-compile-cache");
  const others = join(shared, versionName(ME + 1));
  const unknown = join(shared, "not-a-version");
  const nested = join(folder, "nested");
  for (const directory of [others, unknown, nested]) mkdirSync(directory);
  const outside = entry(fresh("cc-outside"), "target");
  symlinkSync(join(outside, ".."), join(shared, `v22.0.0-x64-0a1b2c3d-${ME}`));
  const kept = [entry(others, "a"), entry(unknown, "a"), entry(shared, "loose"), entry(nested, "a"), outside];
  const link = join(folder, "link");
  symlinkSync(outside, link);
  const report = sweep(root, { now: pastEveryWrite() });
  for (const path of [...kept, link, nested]) assert.ok(existsSync(path), path);
  assert.deepEqual([report.compileCache?.removed, report.compileCache?.failed], [0, []]);
});

/** An owner reading in which `theirs` is another user's and everything else this user's. */
const ownedByAnother = (theirs: string) => (path: string) => ({ uid: path === theirs ? ME + 1 : ME, dev: 1 });

test("HEY-664: nothing is removed through a cache, a version folder or an entry that another user owns", () => {
  const { root, folder } = cache("cc-owner");
  const old = entry(folder, "a");
  for (const theirs of [join(root, "node-compile-cache"), folder, old]) {
    assert.equal(sweep(root, { owner: ownedByAnother(theirs) }).compileCache?.removed, 0, theirs);
    assert.ok(existsSync(old), theirs);
  }
  assert.equal(sweep(root, { owner: ownedByAnother("") }).compileCache?.removed, 1, "and with all three this user's it goes");
});

test("HEY-664: a compile cache that is a symbolic link is left alone", () => {
  const { root: elsewhere, folder } = cache("cc-real");
  const old = entry(folder, "0000aaaa");
  const root = fresh("cc-linked-root");
  symlinkSync(join(elsewhere, "node-compile-cache"), join(root, "node-compile-cache"));
  assert.deepEqual(sweep(root).compileCache, { dryRun: false, read: 0, removed: 0, failed: [] });
  assert.ok(existsSync(old));
});

test("HEY-664: a run stops at its budget, pausing after each removal, and the next one goes on", () => {
  const { root, folder } = cache("cc-budget");
  const entries = ["a", "b", "c"].map((name) => entry(folder, name));
  const pauses: number[] = [];
  assert.equal(sweep(root, { maxRemovals: 2, pause: (ms) => { pauses.push(ms); } }).compileCache?.removed, 2);
  assert.equal(entries.filter((path) => existsSync(path)).length, 1);
  assert.deepEqual(pauses, [20, 20]);
  assert.equal(sweep(root).compileCache?.removed, 1);
});

test("HEY-664: a run whose time is up reads nothing", () => {
  const { root, folder } = cache("cc-time");
  const old = entry(folder, "a");
  assert.equal(sweep(root, { maxMs: -1 }).compileCache?.read, 0);
  assert.ok(existsSync(old));
});

test("HEY-664: a dry run removes nothing and says what it would remove, within its budget", () => {
  const { root, folder } = cache("cc-dry");
  const entries = [entry(folder, "a"), entry(folder, "b")];
  const report = sweep(root, { dryRun: true, maxRemovals: 1 });
  assert.ok(entries.every((path) => existsSync(path)));
  assert.match(formatDryRunReport(report), /^compile-cache: 1 entries read, 1 would be removed \(last written over 24\.0h ago\), 0 failed\b/m);
});

test("HEY-664: the report's line is there when nothing else was classified, and not when there is no cache or it was not asked for", () => {
  const { root, folder } = cache("cc-report");
  entry(folder, "a");
  assert.doesNotMatch(formatAppliedReport(run(root, { families: ["aged"] })), /compile-cache:/);
  const applied = formatAppliedReport(sweep(root));
  assert.match(applied, /nothing to remove: 0 classified path/);
  assert.match(applied, /^compile-cache: 1 entries read, 1 removed \(last written over 24\.0h ago\), 0 failed\b/m);
  const none = sweep(fresh("cc-none"));
  assert.doesNotMatch(formatAppliedReport(none), /compile-cache:/);
});

/** A pause during which `folder` and what is in it goes, as when another program removes it. */
const removing = (folder: string) => (): void => rmSync(folder, { recursive: true, force: true });

test("HEY-664: an entry that has gone meanwhile counts for nothing", () => {
  const { root, folder } = cache("cc-gone");
  entry(folder, "a");
  entry(folder, "b");
  const report = sweep(root, { pause: removing(folder) });
  assert.deepEqual(report.compileCache, { dryRun: false, read: 1, removed: 1, failed: [] });
});

/** One run over `root`, with a budget of one removal, while nothing can be removed from `folder`. */
function sweepReadOnly(root: string, folder: string): ReturnType<typeof sweep> {
  chmodSync(folder, 0o500);
  return sweepThenRestore(root, folder);
}

function sweepThenRestore(root: string, folder: string): ReturnType<typeof sweep> {
  try {
    return sweep(root, { maxRemovals: 1 });
  } finally {
    chmodSync(folder, 0o700);
  }
}

test("HEY-664: an entry that cannot be removed is counted and said, spends no budget, and the run goes on", { skip: ME === 0 ? "root removes from any folder" : false }, () => {
  const { root, folder } = cache("cc-fail");
  const free = entry(folder, "b");
  const other = join(root, "node-compile-cache", `v22.0.0-x64-0a1b2c3d-${ME}`);
  mkdirSync(other);
  const held = entry(other, "a");
  const report = sweepReadOnly(root, other);
  assert.equal(existsSync(free), false);
  const failed = report.compileCache?.failed.map(({ path }) => path);
  assert.deepEqual([report.compileCache?.removed, failed], [1, [held]]);
  assert.match(formatAppliedReport(report), /1 failed.*\n.*node-compile-cache.*EACCES/);
});

test("HEY-664: a version folder that cannot be listed is counted and said, and the run goes on", { skip: ME === 0 ? "root lists any folder" : false }, () => {
  const { root, folder } = cache("cc-unlisted");
  const other = join(root, "node-compile-cache", `v22.0.0-x64-0a1b2c3d-${ME}`);
  mkdirSync(other);
  const free = entry(folder, "a");
  const report = sweepClosed(root, other);
  assert.equal(existsSync(free), false);
  assert.deepEqual(report.compileCache?.failed.map(({ path }) => path), [other]);
});

test("HEY-664: a cache that cannot be listed or looked at is counted and said, and does not stop the run", { skip: ME === 0 ? "root lists any folder" : false }, () => {
  const { root } = cache("cc-closed");
  const shared = join(root, "node-compile-cache");
  assert.deepEqual(sweepClosed(root, shared).compileCache?.failed.map(({ path }) => path), [shared]);
  const notADirectory = entry(fresh("cc-file"), "root");
  const failed = sweep(notADirectory).compileCache?.failed.map(({ path }) => path);
  assert.deepEqual(failed, [join(notADirectory, "node-compile-cache")]);
});

/** One run over `root` while `folder` cannot be opened at all. */
function sweepClosed(root: string, folder: string): ReturnType<typeof sweep> {
  chmodSync(folder, 0o000);
  return sweepThenRestore(root, folder);
}

test("HEY-664: the report says the first ten failures, as errors, and counts them all", () => {
  const failed = Array.from({ length: 11 }, (_, index) => ({ path: `/tmp/entry-${index}`, reason: "EACCES" }));
  const report = sweep(cache("cc-many").root);
  const printed = formatAppliedReport({ ...report, compileCache: { dryRun: false, read: 11, removed: 0, failed } });
  assert.match(printed, /, 11 failed level=info$/m);
  assert.equal(printed.match(/^ {2}\/tmp\/entry-\d+ -- EACCES level=error$/gm)?.length, 10);
});

test("HEY-664: a run given no pause of its own still removes", () => {
  const { root, folder } = cache("cc-pause");
  entry(folder, "a");
  assert.deepEqual(sweep(root, { pause: undefined }).compileCache, { dryRun: false, read: 1, removed: 1, failed: [] });
});

test("HEY-664: the compile cache is the timer's family, and no other flag's", () => {
  assert.ok(cliFamilies(["--apply", "--timer"])?.includes("compile-cache"));
  assert.equal(cliFamilies(["--apply", "--fixtures-only"])?.includes("compile-cache"), false);
  assert.equal(cliFamilies(["--apply"]), undefined);
});
