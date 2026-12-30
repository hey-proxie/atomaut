/**
 * A half-removed tree is found by its name, so a pass with no state of its own takes it at any age.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, lstatSync, mkdirSync, opendirSync, readdirSync, symlinkSync, unlinkSync, utimesSync, writeFileSync } from "node:fs";
import { userInfo } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import { compareCodeUnits } from "../../lib/code-unit-order.ts";
import { present } from "../../lib/present.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { poolFixture } from "../pool/pool-fixture.ts";
import { Budget } from "./bounded-removal.ts";
import { LEGACY_EXAMINED_PER_PASS, LEGACY_TMP_ROOT_ENV, legacyRootOf, newLegacySweepState, sweepLegacyTemporary } from "./legacy-temporary.ts";
import type { InfoOverrides, LegacyTemporary, LockedTree, ModeStep, PoolLegacyDependencies } from "./legacy-temporary.types.ts";
import { openEntriesOf } from "./legacy-temporary/open-entries.ts";
import { DOOMED_PREFIX, isLegacy, LEGACY_MIN_AGE_MS } from "./legacy-temporary/takeable-entries.ts";
import { MAX_REMOVALS_PER_PASS, sweepRunTemporary } from "./run-isolation.ts";

const NOW = Date.UTC(2026, 9, 26, 21, 0, 0);
const OWN = userInfo().uid;

/**
 * A pool context that holds only what the legacy sweep reads: the directory it is given, the clock, and the cursor it keeps.
 * @param legacyTemporary the directory the sweep is given, or none
 * @param now the time the clock gives
 */
const contextOver = (legacyTemporary: LegacyTemporary | undefined, now = NOW): PoolContext => ({ deps: { legacyTmp: legacyTemporary }, now: () => now, legacySweep: newLegacySweepState() }) as unknown as PoolContext;

function makeAgedTree(root: string, name: string, ms: number): void {
  mkdirSync(join(root, name));
  writeFileSync(join(root, name, "inner"), "");
  ageTree(join(root, name), ms);
}

const age = (path: string, ms: number): void => { const at = new Date(NOW - ms); utimesSync(path, at, at); };
/** `path` and its direct children, all last modified `ms` before NOW: a directory is idle when what is in it is. */
const ageTree = (path: string, ms: number): void => { for (const child of readdirSync(path)) age(join(path, child), ms); age(path, ms); };
const names = (root: string): string[] => readdirSync(root).toSorted(compareCodeUnits);
const budgetOf = (left = MAX_REMOVALS_PER_PASS): Budget => new Budget(left);
const DAY = LEGACY_MIN_AGE_MS;

test("A11-303: an entry the agent owns is taken once it is a day old and not before", async () => {
  const root = temporaryDirectory("legacy-tmp-");
  writeFileSync(join(root, "ae-old"), "");
  writeFileSync(join(root, "ae-edge"), "");
  writeFileSync(join(root, "ae-young"), "");
  mkdirSync(join(root, "tmp.OldDir"));
  writeFileSync(join(root, "tmp.OldDir", "inner"), "");
  age(join(root, "ae-old"), DAY + 1000);
  age(join(root, "ae-edge"), DAY);
  age(join(root, "ae-young"), DAY - 1000);
  ageTree(join(root, "tmp.OldDir"), 3 * DAY);
  await sweepLegacyTemporary(contextOver({ root, procRoot: fakeProc() }), budgetOf());
  assert.deepEqual(names(root), ["ae-young"], "a file of a day and a bit, a file of exactly a day, and a directory with what it holds are gone; the young one stays");
});

test("A11-303: an entry another user owns is left, however old", async () => {
  const root = temporaryDirectory("legacy-tmp-");
  writeFileSync(join(root, "ae-theirs"), "");
  writeFileSync(join(root, "ae-ours"), "");
  age(join(root, "ae-theirs"), 5 * DAY);
  age(join(root, "ae-ours"), 5 * DAY);
  await sweepLegacyTemporary(contextOver({ root, uid: OWN + 1, procRoot: fakeProc() }), budgetOf());
  assert.deepEqual(names(root), ["ae-ours", "ae-theirs"], "taken as another user, none is the agent's");
  await sweepLegacyTemporary(contextOver({ root, uid: OWN, procRoot: fakeProc() }), budgetOf());
  assert.deepEqual(names(root), [], "CONTROL: as the user who owns them, both go");
});

test("A11-303: an entry a process has open or stands in is left, whatever it is called; one it cannot see is not guessed at", async () => {
  const root = temporaryDirectory("legacy-tmp-");
  for (const name of ["held-file", "held-cwd", "held-nested", "free"]) makeAgedTree(root, name, 4 * DAY);
  mkdirSync(join(root, "held-nested", "deep"));
  const proc = fakeProc([[101, "3", join(root, "held-file", "inner")], [102, "cwd", join(root, "held-cwd")], [103, "7", join(root, "held-nested", "deep", "x.log (deleted)")]]);
  assert.deepEqual([...present(await openEntriesOf(root, proc), "the entries open in the root directory")].toSorted(compareCodeUnits), ["held-cwd", "held-file", "held-nested"], "the first path segment under the directory, from an fd, a cwd and a deleted file");
  await sweepLegacyTemporary(contextOver({ root, procRoot: proc }), budgetOf());
  assert.deepEqual(names(root), ["held-cwd", "held-file", "held-nested"], "only the one nothing holds is taken");
  const blind = temporaryDirectory("legacy-tmp-");
  writeFileSync(join(blind, "ae-old"), "");
  age(join(blind, "ae-old"), 4 * DAY);
  await sweepLegacyTemporary(contextOver({ root: blind, procRoot: join(blind, "no-proc-here") }), budgetOf());
  assert.deepEqual(names(blind), ["ae-old"], "a /proc that cannot be listed says nothing about what is open, so nothing is taken");
});

test("A11-303: a pass takes at most the budget, and the next pass takes more", async () => {
  const root = temporaryDirectory("legacy-tmp-");
  const total = MAX_REMOVALS_PER_PASS + 120;
  for (let at = 0; at < total; at++) { writeFileSync(join(root, `ae-${at}`), ""); age(join(root, `ae-${at}`), 2 * DAY); }
  const context = contextOver({ root, procRoot: fakeProc() });
  await sweepLegacyTemporary(context, budgetOf());
  assert.equal(readdirSync(root).length, total - MAX_REMOVALS_PER_PASS, "one pass removes its budget and no more");
  await sweepLegacyTemporary(context, budgetOf());
  assert.equal(readdirSync(root).length, 0, "the next pass finishes it");
});

test("A11-303: a pass looks at no more than LEGACY_EXAMINED_PER_PASS names, and the cursor moves on so the old entries behind the young are reached", async () => {
  const root = temporaryDirectory("legacy-tmp-");
  const total = LEGACY_EXAMINED_PER_PASS * 2 + 300;
  const old = new Set<string>();
  const entries = Array.from({ length: total }, (_, at) => `ae-${at}`);
  for (const entry of entries) writeFileSync(join(root, entry), "");
  const sampled = entries.filter((_, at) => at % 7 === 0);
  for (const entry of sampled) {
    age(join(root, entry), 2 * DAY);
    old.add(entry);
  }
  const context = contextOver({ root, procRoot: fakeProc() });
  await sweepLegacyTemporary(context, budgetOf(Infinity));
  const left = new Set(readdirSync(root));
  const removed = [...old.difference(left)];
  assert.ok(removed.length > 0 && removed.length < old.size, `the first pass reaches some of the old entries (${removed.length} of ${old.size}), not all: it examined ${LEGACY_EXAMINED_PER_PASS} of ${total} names`);
  for (let pass = 0; pass < 4; pass++) await sweepLegacyTemporary(context, budgetOf(Infinity));
  assert.deepEqual(readdirSync(root).filter((name) => old.has(name)), [], "a few passes later every old entry is gone");
  assert.equal(readdirSync(root).length, total - old.size, "and every young one is left");
});

test("A11-303: a directory the budget stopped in is finished by the next pass, though removing its children made it young", async () => {
  const root = temporaryDirectory("legacy-tmp-");
  mkdirSync(join(root, "tmp.Big"));
  for (let at = 0; at < 30; at++) writeFileSync(join(root, "tmp.Big", `f${at}`), "");
  ageTree(join(root, "tmp.Big"), 2 * DAY);
  const context = contextOver({ root, procRoot: fakeProc() });
  await sweepLegacyTemporary(context, budgetOf(10));
  assert.deepEqual(names(root), [`${DOOMED_PREFIX}tmp.Big`], "it was renamed whole and 10 of its entries removed, so the name it had no longer stands");
  assert.equal(readdirSync(join(root, `${DOOMED_PREFIX}tmp.Big`)).length, 20);
  for (let pass = 0; pass < 3; pass++) await sweepLegacyTemporary(context, budgetOf(10));
  assert.deepEqual(names(root), [], "three more passes of 10 take the rest, and then the directory itself (30 files and the directory are 31 removals)");
  mkdirSync(join(root, `${DOOMED_PREFIX}tmp.Half`));
  writeFileSync(join(root, `${DOOMED_PREFIX}tmp.Half`, "f"), "");
  await sweepLegacyTemporary(contextOver({ root, procRoot: fakeProc() }, NOW), budgetOf());
  assert.deepEqual(names(root), []);
});

test("A11-303: a link is removed as itself, its target left; a name a session keeps alive is left; only a file, a directory or a link is ever taken", async () => {
  const root = temporaryDirectory("legacy-tmp-");
  const target = temporaryDirectory("legacy-tmp-target-");
  writeFileSync(join(target, "keep.txt"), "not the sweep's");
  symlinkSync(target, join(root, "link"));
  for (const kept of [".X11-unix", "claude-1000", "tmux-1000", "ssh-AbCd", "systemd-private-1234-x", "snap-private-tmp"]) { mkdirSync(join(root, kept)); age(join(root, kept), 9 * DAY); }
  await sweepLegacyTemporary(contextOver({ root, procRoot: fakeProc() }, Date.now() + 3 * DAY), budgetOf());
  assert.deepEqual(names(root).filter((name) => name === "link"), [], "the link, made just now, is three days old on the clock the pool is given, and is removed");
  assert.deepEqual(readdirSync(target), ["keep.txt"], "and its target is left");
  assert.deepEqual(names(root), [".X11-unix", "claude-1000", "snap-private-tmp", "ssh-AbCd", "systemd-private-1234-x", "tmux-1000"]);
  const info = (over: InfoOverrides) => ({ uid: OWN, dev: 1, mtimeMs: NOW - 2 * DAY, ...over, isFile: () => over.file ?? true, isDirectory: () => over.dir ?? false, isSymbolicLink: () => over.link ?? false });
  assert.equal(isLegacy("ae-x", info({}), { uid: OWN, dev: 1, now: NOW }), true);
  assert.equal(isLegacy("ae-sock", info({ file: false }), { uid: OWN, dev: 1, now: NOW }), false, "a socket, pipe or device is no file, directory or link: its path is how its clients find it");
  assert.equal(isLegacy(`${DOOMED_PREFIX}x`, info({ mtimeMs: NOW }), { uid: OWN, dev: 1, now: NOW }), true, "a half-removed tree of the sweep's own is taken at any age");
  assert.equal(isLegacy(".hidden", info({}), { uid: OWN, dev: 1, now: NOW }), false);
  assert.equal(isLegacy("a-mount", info({ dev: 2 }), { uid: OWN, dev: 1, now: NOW }), false, "an entry on another filesystem is a mount point, not litter");
});

test("A11-303: the board's own sweep clears /tmp as well as the run directories, and does nothing in /tmp when the pool names no directory", async () => {
  const root = temporaryDirectory("legacy-tmp-");
  writeFileSync(join(root, "ae-old"), "");
  age(join(root, "ae-old"), 2 * DAY);
  await sweepRunTemporary(contextOver(undefined));
  assert.deepEqual(names(root), ["ae-old"], "no directory named: untouched");
  await sweepRunTemporary(contextOver({ root, procRoot: fakeProc() }));
  assert.deepEqual(names(root), [], "named: the sweep that removes the run directories removes it too");
  writeFileSync(join(root, "ae-older"), "");
  age(join(root, "ae-older"), 2 * DAY);
  const made = poolFixture({ keys: [], now: () => NOW });
  await made.restart({ legacyTmp: { root, procRoot: fakeProc() } }).tick();
  assert.deepEqual(names(root), []);
});

test("A11-303: a directory that is not there is nothing to sweep, and a sweep that fails says so and does not throw", async () => {
  const missing = contextOver({ root: join(temporaryDirectory("legacy-tmp-"), "missing"), procRoot: fakeProc() });
  await assert.doesNotReject(() => sweepLegacyTemporary(missing, budgetOf()));
  const root = temporaryDirectory("legacy-tmp-");
  writeFileSync(join(root, "ae-old"), "");
  age(join(root, "ae-old"), 2 * DAY);
  await assert.doesNotReject(() => sweepLegacyTemporary(contextOver({ root, procRoot: fakeProc() }), budgetOf(0)));
  assert.ok(existsSync(join(root, "ae-old")), "a spent budget removes nothing");
});

test("A11-303: a half-removed tree that a process holds is left, and is still the next pass's to finish once the process lets go", async () => {
  const root = temporaryDirectory("legacy-tmp-");
  const doomed = `${DOOMED_PREFIX}tmp.Held`;
  mkdirSync(join(root, doomed));
  writeFileSync(join(root, doomed, "f"), "");
  const context = contextOver({ root, procRoot: fakeProc([[201, "cwd", join(root, doomed)]]) });
  context.legacySweep.doomed.push(doomed);
  await sweepLegacyTemporary(context, budgetOf());
  assert.deepEqual(names(root), [doomed], "held: left");
  assert.deepEqual(context.legacySweep.doomed, [doomed], "and remembered, not forgotten until the cursor comes round");
  (context.deps as PoolLegacyDependencies).legacyTmp = { root, procRoot: fakeProc() };
  await sweepLegacyTemporary(context, budgetOf());
  assert.deepEqual(names(root), [], "let go: finished");
});

test("A11-303: a directory is not idle because its own mtime is old: a child modified inside the day, a pipe or socket in it, or a unix socket a process listens on keeps it", async () => {
  const root = temporaryDirectory("legacy-tmp-");
  for (const name of ["rewritten", "has-pipe", "listening", "idle"]) { mkdirSync(join(root, name)); writeFileSync(join(root, name, "state"), ""); }
  execFileSync("mkfifo", [join(root, "has-pipe", "ipc")]);
  age(join(root, "rewritten", "state"), DAY - 60_000);
  age(join(root, "idle", "state"), 3 * DAY);
  age(join(root, "listening", "state"), 3 * DAY);
  for (const name of ["rewritten", "has-pipe", "listening", "idle"]) age(join(root, name), 4 * DAY);
  const proc = fakeProc();
  mkdirSync(join(proc, "net"));
  writeFileSync(join(proc, "net", "unix"), `Num RefCount Protocol Flags Type St Inode Path\n0000: 00000002 00000000 00010000 0001 01 1234 ${join(root, "listening", "s.sock")}\n0001: 00000002 00000000 00000000 0001 03 99\n`);
  await sweepLegacyTemporary(contextOver({ root, procRoot: proc }), budgetOf());
  assert.deepEqual(names(root), ["has-pipe", "listening", "rewritten"], "only the directory whose every child is old, with no pipe and no listener, goes");
});

test("A11-303: the entry that holds the pool's private base is left, whatever its age", async () => {
  const root = temporaryDirectory("legacy-tmp-");
  mkdirSync(join(root, "boards", "run-t-NBF-1"), { recursive: true });
  mkdirSync(join(root, "other"));
  age(join(root, "boards", "run-t-NBF-1"), 4 * DAY);
  age(join(root, "boards"), 4 * DAY);
  age(join(root, "other"), 4 * DAY);
  const context = { ...contextOver({ root, procRoot: fakeProc() }), runTmpBase: join(root, "boards") } as unknown as PoolContext;
  await sweepLegacyTemporary(context, budgetOf());
  assert.deepEqual(names(root), ["boards"], "the base is the run sweep's to clear, not this one's");
});

const SKIP_AS_ROOT = { skip: userInfo().uid === 0 ? "root reads any directory" : false };
const modeOf = (path: string): number => lstatSync(path).mode & 0o777;

/** Runs `step`, then gives `path` back the mode that lets the temporary directory be removed. */
async function runThenOpen(path: string, step: ModeStep): Promise<void> {
  try {
    await step();
  } finally {
    chmodSync(path, 0o700);
  }
}

/** An old entry `name` of `root` holding a link to `outside` and a folder of `mode`, with a file in it when the mode lets one stay listed. */
function makeLockedTree(root: string, name: string, { mode, outside }: LockedTree): void {
  const locked = join(root, name, "locked");
  mkdirSync(locked, { recursive: true });
  if (mode === 0o500) writeFileSync(join(locked, "f"), "");
  symlinkSync(outside, join(root, name, "link"));
  ageTree(locked, 2 * DAY);
  chmodSync(locked, mode);
  age(join(root, name), 2 * DAY);
}

test("HEY-429: an entry with an unlistable or read-only folder is set aside and gone after one pass, and a symlink in it leaves its target alone", SKIP_AS_ROOT, async () => {
  const root = temporaryDirectory("legacy-tmp-");
  const outside = temporaryDirectory("legacy-outside-");
  writeFileSync(join(outside, "keep"), "");
  chmodSync(outside, 0o500);
  await runThenOpen(outside, async () => {
    makeLockedTree(root, "ccl-review-a", { mode: 0o100, outside });
    makeLockedTree(root, "ccl-review-b", { mode: 0o500, outside });
    await sweepLegacyTemporary(contextOver({ root, procRoot: fakeProc() }, Date.now() + 2 * DAY), budgetOf());
    assert.deepEqual(names(root), []);
    assert.equal(modeOf(outside), 0o500);
    assert.ok(existsSync(join(outside, "keep")));
  });
});

test("HEY-429: an old entry that itself cannot be listed, and was not set aside, is left with its mode", SKIP_AS_ROOT, async () => {
  const root = temporaryDirectory("legacy-tmp-");
  const entry = join(root, "tmp.Locked");
  mkdirSync(entry);
  age(entry, 2 * DAY);
  chmodSync(entry, 0o100);
  await runThenOpen(entry, async () => {
    await sweepLegacyTemporary(contextOver({ root, procRoot: fakeProc() }), budgetOf());
    assert.equal(modeOf(entry), 0o100);
  });
});

/**
 * A sweep over a pool with a parked run whose directory, and the file in it, are two days old, on a `/tmp` stand-in.
 * @param root the `/tmp` stand-in
 * @param base the pool's private base, as the pool is given it
 */
async function sweepWithParkedRun(root: string, base: string): Promise<void> {
  mkdirSync(join(base, "run-t-A11-1"));
  writeFileSync(join(base, "run-t-A11-1", "scratch"), "");
  ageTree(join(base, "run-t-A11-1"), 2 * DAY);
  age(base, 2 * DAY);
  const entries = [{ ticket: { key: "A11-1" }, phase: "finished", workspace: "w1" }];
  const context = { ...contextOver({ root, procRoot: fakeProc() }), runTmpBase: base, store: { get: () => ({ entries }) }, herdrCall: async () => "{}", settings: {} };
  await sweepRunTemporary(context as unknown as PoolContext);
}

/** A `/proc` of the processes `held` describes: each `[pid, kind, target]` is a link of that process, `cwd` or `fd/<n>`. */
function fakeProc(held: readonly (readonly [number, string, string])[] = []): string {
  const proc = temporaryDirectory("legacy-proc-");
  for (const link of held) addProcessLink(proc, link);
  return proc;
}

function addProcessLink(proc: string, [pid, kind, target]: readonly [number, string, string]): void {
  const directory = join(proc, String(pid));
  mkdirSync(join(directory, "fd"), { recursive: true });
  symlinkSync(target, join(directory, kind === "cwd" ? "cwd" : join("fd", kind)));
}

test("HEY-457: /tmp, swept first, takes nothing of a run's when the private base is /tmp itself or is a link into it", async () => {
  const itself = temporaryDirectory("legacy-tmp-");
  writeFileSync(join(itself, "ae-old"), "");
  age(join(itself, "ae-old"), 2 * DAY);
  await sweepWithParkedRun(itself, itself);
  assert.deepEqual(names(itself), ["run-t-A11-1"], "what is no run's is still taken");
  assert.deepEqual(names(join(itself, "run-t-A11-1")), ["scratch"], "the base is /tmp");
  const root = temporaryDirectory("legacy-tmp-");
  mkdirSync(join(root, "base"));
  const link = join(temporaryDirectory("legacy-tmp-link-"), "base");
  symlinkSync(join(root, "base"), link);
  await sweepWithParkedRun(root, link);
  assert.deepEqual(names(join(root, "base", "run-t-A11-1")), ["scratch"], "the base is a link into /tmp");
});

test("HEY-457: a private base that is a link in /tmp leading out of it keeps the link", async () => {
  const root = temporaryDirectory("legacy-tmp-");
  symlinkSync(temporaryDirectory("legacy-tmp-base-"), join(root, "base"));
  const context = { ...contextOver({ root, procRoot: fakeProc() }, Date.now() + 3 * DAY), runTmpBase: join(root, "base") };
  await sweepLegacyTemporary(context as unknown as PoolContext, budgetOf());
  assert.deepEqual(names(root), ["base"]);
});

test("HEY-457: a pass that runs out of its budget leaves the cursor before the names it did not try", async () => {
  const root = temporaryDirectory("legacy-tmp-");
  for (let at = 0; at < LEGACY_EXAMINED_PER_PASS + 200; at++) { writeFileSync(join(root, `ae-${at}`), ""); age(join(root, `ae-${at}`), 2 * DAY); }
  const context = contextOver({ root, procRoot: fakeProc() });
  await sweepLegacyTemporary(context, budgetOf(100));
  assert.equal(context.legacySweep.skip, 0);
});

test("HEY-457: with the private base elsewhere, an old entry of /tmp named like a run's directory is taken", async () => {
  const root = temporaryDirectory("legacy-tmp-");
  makeAgedTree(root, "run-t-left", 2 * DAY);
  const context = { ...contextOver({ root, procRoot: fakeProc() }), runTmpBase: temporaryDirectory("legacy-tmp-base-") };
  await sweepLegacyTemporary(context as unknown as PoolContext, budgetOf());
  assert.deepEqual(names(root), []);
});

/** The names of `root` in the order a directory stream gives them, which is the order the cursor counts in. */
function namesInStreamOrder(root: string): string[] {
  const stream = opendirSync(root);
  const read: string[] = [];
  for (let entry = stream.readSync(); entry !== null; entry = stream.readSync()) read.push(entry.name);
  stream.closeSync();
  return read;
}

test("HEY-457: the cursor stops before the first untried name when the budget runs out, and starts again once a round has tried them all", async () => {
  const root = temporaryDirectory("legacy-tmp-");
  for (let at = 0; at < 10; at++) writeFileSync(join(root, `ae-${at}`), "");
  for (const name of namesInStreamOrder(root).slice(5)) age(join(root, name), 2 * DAY);
  const context = contextOver({ root, procRoot: fakeProc() });
  await sweepLegacyTemporary(context, budgetOf(2));
  assert.equal(context.legacySweep.skip, 5, "the five young names are passed, the three old ones left are not");
  await sweepLegacyTemporary(context, budgetOf());
  assert.equal(context.legacySweep.skip, 0);
  assert.equal(readdirSync(root).length, 5);
});

test("HEY-457: a spent pass leaves its cursor past the names it tried and could not remove", async () => {
  const root = temporaryDirectory("legacy-tmp-");
  for (let at = 0; at < 10; at++) writeFileSync(join(root, `${"n".repeat(248)}-${at}`), "");
  for (const name of namesInStreamOrder(root).slice(0, 3)) {
    unlinkSync(join(root, name));
    mkdirSync(join(root, name));
  }
  for (const name of readdirSync(root)) age(join(root, name), 2 * DAY);
  const context = contextOver({ root, procRoot: fakeProc() });
  await sweepLegacyTemporary(context, budgetOf(2));
  assert.equal(readdirSync(root).length, 8, "two files are taken; the three directories cannot be set aside, their names being too long to lengthen");
  assert.equal(context.legacySweep.skip, 3);
});

test("HEY-518: the legacy root is /tmp unless the environment names one that is not empty", () => {
  assert.equal(legacyRootOf({}), "/tmp");
  assert.equal(legacyRootOf({ [LEGACY_TMP_ROOT_ENV]: "" }), "/tmp");
  assert.equal(legacyRootOf({ [LEGACY_TMP_ROOT_ENV]: "/own/legacy" }), "/own/legacy");
});
