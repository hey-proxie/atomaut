// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- every `pruneTemporary` here is handed a fake `run`, and no family that reads the pull request list is run
/**
 * HEY-429: the `/tmp` prune finishes the directories the board's sweep set aside, and states the level of what it reports. It imports nothing of the janitor's shared fixture, which needs the repository's history.
 */
import { test } from "node:test";
import type { ModeStep } from "./aged-family.types.ts";
import assert from "node:assert/strict";
import { chmodSync, existsSync, lstatSync, mkdirSync, readdirSync, rmSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { compareCodeUnits } from "../../lib/code-unit-order.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { shapeOf } from "../../monitoring/own-journal/rules.ts";
import { formatAppliedReport, pruneTemporary } from "../../prune-tmp-program.ts";
import { REMOVAL_LOG_ENV } from "../../worktree/worktree-removal.ts";

const ME = process.getuid?.() ?? 0;
const HOUR_MS = 3_600_000;
const NOW = Date.UTC(2026, 9, 6, 18, 0, 0);

const fresh = (label: string): string => temporaryDirectory(`${label}-`);

/** One applying run over `root`, with no real `/proc`, `gh`, claim or pause; `dependencies` override these. */
function run(root: string, dependencies: NonNullable<Parameters<typeof pruneTemporary>[1]> = {}) {
  process.env[REMOVAL_LOG_ENV] = join(fresh("set-aside-log"), "worktree-removals");
  return pruneTemporary(root, {
    dryRun: false, now: NOW, procRoot: fakeProc(), run: () => "[]", claim: () => ({ refused: false }), pause: () => {}, ...dependencies,
  });
}

/** A `/proc` with an empty socket table and, when `held` is given, one process that names it in its argv. */
function fakeProc(held?: string): string {
  const proc = fresh("set-aside-proc");
  mkdirSync(join(proc, "net"));
  writeFileSync(join(proc, "net", "unix"), "Num       RefCount Protocol Flags    Type St Inode Path\n");
  if (held !== undefined) addProcess(proc, held);
  return proc;
}

function addProcess(proc: string, held: string): void {
  mkdirSync(join(proc, "4242"));
  writeFileSync(join(proc, "4242", "cmdline"), `node\0${held}\0`);
}

/** A file `name` under `root`, last written `hoursOld` hours before NOW. */
function leftoverFile(root: string, name: string, hoursOld: number): string {
  const path = join(root, name);
  writeFileSync(path, "x");
  const when = new Date(NOW - hoursOld * HOUR_MS);
  utimesSync(path, when, when);
  return path;
}

function runThenRestoreMode(directory: string, step: ModeStep): void {
  try {
    step();
  } finally {
    chmodSync(directory, 0o755);
  }
}

const SKIP_AS_ROOT = { skip: process.getuid?.() === 0 ? "root reads any directory" : false };
/** The families the prune timer runs with. */
const TIMER_FAMILIES: ("fixture" | "doomed" | "aged")[] = ["fixture", "doomed", "aged"];
const modeOf = (path: string): number => lstatSync(path).mode & 0o777;

/** A directory at `entry`, named as the board's sweep names one it set aside, holding one folder of `mode` with `files` files, written an instant ago. */
function setAside(entry: string, mode: number, files = 0): string {
  const locked = leftoverDirectory(join(entry, "locked"), files);
  chmodSync(locked, mode);
  utimesSync(entry, new Date(NOW), new Date(NOW));
  return entry;
}

function leftoverDirectory(path: string, files: number): string {
  mkdirSync(path, { recursive: true });
  for (let i = 0; i < files; i += 1) writeFileSync(join(path, `f${i}`), "x");
  return path;
}

test("HEY-429: an entry the board set aside goes at any age, with its unlistable and its read-only folders", SKIP_AS_ROOT, () => {
  const root = fresh("aged-set-aside");
  const unlistable = setAside(join(root, ".org-sweep-ccl-review-a"), 0o100);
  const readOnly = setAside(join(root, ".org-sweep-ccl-review-b"), 0o500, 1);
  const report = run(root, { families: TIMER_FAMILIES });
  assert.deepEqual(report.failed, []);
  assert.deepEqual(report.removed.toSorted(compareCodeUnits), [unlistable, readOnly]);
  assert.deepEqual(readdirSync(root), []);
});

test("HEY-429: a set-aside entry the budget stopped is finished by a later run, unlistable folder and all", SKIP_AS_ROOT, () => {
  const root = fresh("aged-set-aside-partial");
  setAside(join(root, ".org-sweep-big"), 0o100, 4);
  assert.equal(run(root, { families: TIMER_FAMILIES, maxRemovals: 2 }).partial.length, 1);
  run(root, { families: TIMER_FAMILIES });
  assert.deepEqual(readdirSync(root), []);
});

test("HEY-429: an unlistable folder in an entry that was not set aside is refused, and keeps its mode", SKIP_AS_ROOT, () => {
  const root = fresh("aged-not-set-aside");
  const entry = leftoverDirectory(join(root, "work"), 0);
  const locked = leftoverDirectory(join(entry, "locked"), 0);
  const old = new Date(NOW - 99 * HOUR_MS);
  for (const path of [locked, entry]) utimesSync(path, old, old);
  chmodSync(locked, 0o100);
  runThenRestoreMode(locked, () => {
    const report = run(root, { families: TIMER_FAMILIES });
    assert.match(report.refused[0].reason, /its newest write time could not be read/);
    assert.equal(modeOf(locked), 0o100);
  });
});

test("HEY-429: a symlink inside a set-aside entry is unlinked, and its target keeps its mode and its file", SKIP_AS_ROOT, () => {
  const root = fresh("aged-set-aside-link");
  const outside = leftoverDirectory(join(fresh("aged-set-aside-outside"), "t"), 1);
  chmodSync(outside, 0o500);
  runThenRestoreMode(outside, () => {
    const entry = setAside(join(root, ".org-sweep-linked"), 0o100);
    symlinkSync(outside, join(entry, "link"));
    run(root, { families: TIMER_FAMILIES });
    assert.deepEqual(readdirSync(root), []);
    assert.equal(modeOf(outside), 0o500);
    assert.ok(existsSync(join(outside, "f0")));
  });
});

test("HEY-429: a set-aside entry that a process holds, or that another user owns, is refused, and a file of the name waits its day", () => {
  const root = fresh("aged-set-aside-refused");
  const entry = setAside(join(root, ".org-sweep-held"), 0o755);
  const file = leftoverFile(root, ".org-sweep-file", 1);
  const held = run(root, { families: TIMER_FAMILIES, procRoot: fakeProc(entry) });
  assert.match(held.refused.find((refusal) => refusal.path === entry)?.reason ?? "", /a running process holds this open/);
  const theirs = run(root, { families: TIMER_FAMILIES, uid: ME + 1 });
  assert.match(theirs.refused.find((refusal) => refusal.path === entry)?.reason ?? "", /^owned by uid/);
  assert.match(theirs.refused.find((refusal) => refusal.path === file)?.reason ?? "", /^written less than/);
  assert.ok(existsSync(entry) && existsSync(file));
});

const levelOfLine = (line: string): string => shapeOf({ SYSLOG_IDENTIFIER: "node" }, line).level;
const levelsOf = (text: string): Set<string> => new Set(text.split("\n").map((line) => levelOfLine(line)));

test("HEY-429: the report states the level of what it kept and of what it could not remove, with no unit on the line", () => {
  const root = fresh("aged-report-level");
  for (let i = 0; i < 12; i += 1) leftoverFile(root, `error-${i}.log`, 1);
  const kept = formatAppliedReport(run(root, { families: ["aged"] }));
  assert.deepEqual(levelsOf(kept), new Set(["info"]));
  leftoverFile(root, "old.log", 99);
  const failing = run(root, { families: ["aged"], remove: () => { throw new Error("EBUSY: resource busy"); } });
  const lines = formatAppliedReport(failing).split("\n").filter((line) => line.includes("could NOT") || line.includes("EBUSY"));
  assert.deepEqual(lines.map((line) => levelOfLine(line)), ["error", "error"]);
});

test("HEY-429: a worktree in an unlistable folder of a set-aside entry is still claimed, and a dry run changes no mode", SKIP_AS_ROOT, () => {
  const root = fresh("aged-set-aside-claim");
  const entry = join(root, ".org-sweep-claimed");
  const locked = join(entry, "locked");
  leftoverDirectory(join(locked, "wt"), 0);
  writeFileSync(join(locked, "wt", ".git"), "gitdir: nowhere\n");
  chmodSync(locked, 0o100);
  run(root, { families: TIMER_FAMILIES, dryRun: true });
  assert.equal(modeOf(locked), 0o100);
  const report = run(root, { families: TIMER_FAMILIES, claim: () => ({ refused: true, reason: "claimed by a row" }) });
  assert.deepEqual(report.refused.map((refusal) => refusal.reason), ["claimed by a row"]);
  assert.ok(existsSync(join(locked, "wt", ".git")));
});

test("HEY-429: a set-aside entry the board's sweep finishes while the prune takes it is not a failure", () => {
  const root = fresh("aged-set-aside-race");
  const entry = setAside(join(root, ".org-sweep-raced"), 0o755);
  const report = run(root, { families: TIMER_FAMILIES, record: () => { rmSync(entry, { recursive: true, force: true }); } });
  assert.deepEqual(report.failed, []);
  assert.deepEqual(report.removed, [entry]);
});
