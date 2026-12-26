// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- every `pruneTmp` here is handed a fake `run` and `--fixtures-only` never reads the pull request list; the one `gh`-reaching family (review leftovers) is not run, and nothing imported reaches the real `gh`
// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: git -- `installTmpfiles` and `toolForm` never run `git`; the orphan check that does (`orphanOrigin`) is not imported here
/**
 * a11ign/a11ign#3849 (A11-348): THE AGED FAMILY: the agent user's own entries that nothing has written for over a day are removed, whatever
 * they are called, unless a process holds them or another user owns them.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, existsSync, lstatSync, lutimesSync, mkdirSync, readdirSync, rmSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { compareCodeUnits } from "../../lib/code-unit-order.ts";
import type { ModeStep } from "./aged-family.types.ts";
import { shapeOf } from "../../monitoring/own-journal/rules.ts";
import { HOUR_MS, NOW, fresh, run, emptyProc, UNIX_TABLE_HEADER, procHolding, procWithProcess, leftover, DOOMED_PREFIX, agedFamilyOf, agedPaths, classifyEntry, cliFamilies, newestMtimeMs, processStrings, formatAppliedReport } from "./janitor-fixture.ts";

const ME = process.getuid?.() ?? 0;

test("A11-348: an entry of the agent user that nothing has written for over 24 hours is removed, whatever it is called, and a younger one stays", () => {
  const root = fresh("aged");
  const log = leftover(root, "agr.log", { hoursOld: 25 });
  const scratch = leftover(root, "a11-290-accept.9qrIRo", { hoursOld: 48, files: 2 });
  const young = leftover(root, "body7.md", { hoursOld: 23 });
  const report = run(root, { families: ["aged"] });
  assert.equal(existsSync(log), false, "a day-old file goes");
  assert.equal(existsSync(scratch), false, "a two-day-old directory goes with what is in it");
  assert.ok(existsSync(young), "23 hours is inside the window");
  assert.deepEqual(report.removed.toSorted(compareCodeUnits), [scratch, log].toSorted(compareCodeUnits));
  assert.match(report.refused.find((entry) => entry.path === young)?.reason ?? "", /^written less than 24\.0h ago/);
});

test("A11-348: the window is the entry's NEWEST write two levels down, not its own mtime", () => {
  const root = fresh("aged-newest");
  const busy = leftover(root, "run-state", { hoursOld: 72, files: 1 });
  const recent = new Date(NOW - HOUR_MS);
  utimesSync(join(busy, "f0"), recent, recent);
  utimesSync(busy, new Date(NOW - 72 * HOUR_MS), new Date(NOW - 72 * HOUR_MS));
  run(root, { families: ["aged"] });
  assert.ok(existsSync(busy), "its directory reads three days old, but a file in it was written an hour ago");
});

test("A11-348: an entry a running process holds is not removed, however old, and goes once nothing does", () => {
  const root = fresh("aged-held");
  const heldFile = leftover(root, "open.log", { hoursOld: 99 });
  const heldDirectory = leftover(root, "work-dir", { hoursOld: 99, files: 1 });
  const report = run(root, { families: ["aged"], procRoot: procHolding(`${heldFile} ${join(heldDirectory, "f0")}`) });
  assert.ok(existsSync(heldFile) && existsSync(heldDirectory));
  assert.match(report.refused.find((entry) => entry.path === heldFile)?.reason ?? "", /a running process holds this open/);
  assert.match(report.refused.find((entry) => entry.path === heldDirectory)?.reason ?? "", /a running process holds this open/, "a process inside a directory holds the directory");
  run(root, { families: ["aged"] });
  assert.equal(existsSync(heldFile) || existsSync(heldDirectory), false, "the same entries, held by nobody, go");
});

test("A11-348: a directory holding a bound unix socket is held, though no process has it open as a path", () => {
  const root = fresh("aged-socket");
  const server = leftover(root, "qs-AbC123", { hoursOld: 99, files: 1 });
  const proc = emptyProc();
  writeFileSync(join(proc, "net", "unix"), `${UNIX_TABLE_HEADER}0000: 00000002 00000000 00010000 0001 01 1234 ${join(server, "s")}\n0000: 00000002 00000000 00010000 0001 01 1235 @abstract\n`);
  const report = run(root, { families: ["aged"], procRoot: proc });
  assert.ok(existsSync(server));
  assert.match(report.refused[0].reason, /a running process holds this open/);
  run(root, { families: ["aged"] });
  assert.equal(existsSync(server), false, "with the socket gone from the table, it goes");
});

test("A11-348: an entry of another user is refused with its owner named, and so is one whose owner cannot be read", () => {
  const root = fresh("aged-owner");
  const theirs = leftover(root, "x11-socket", { hoursOld: 99 });
  const report = run(root, { families: ["aged"], uid: 4242 });
  assert.ok(existsSync(theirs));
  assert.match(report.refused[0].reason, new RegExp(`^owned by uid ${ME}, not the agent user's 4242`));
  const unreadable = run(root, { families: ["aged"], uid: ME, owner: () => "unknown" });
  assert.ok(existsSync(theirs));
  assert.match(unreadable.refused[0].reason, /its owner and filesystem could not be read/);
});

test("A11-348: the scratchpad root, nested paths and the other families are not the aged family's", () => {
  assert.deepEqual(agedFamilyOf("body.md"), { family: "aged" });
  assert.deepEqual(agedFamilyOf(".agents"), { family: "aged" });
  assert.deepEqual(agedFamilyOf("claude-1000"), { family: "unknown" }, "its mtime says nothing about the sessions written to inside it");
  assert.deepEqual(agedFamilyOf("claude-1001"), { family: "unknown" }, "the scratchpad root of any uid");
  assert.deepEqual(agedFamilyOf("claude-code.log"), { family: "aged" }, "only the root's own spelling is the root");
  assert.deepEqual(agedFamilyOf("body.md/inner"), { family: "unknown" });
  assert.deepEqual(agedFamilyOf("host-units-Ab12Cd"), { family: "unknown" }, "a fixture is the fixture family's");
  assert.deepEqual(agedFamilyOf("rv-2049-leftover"), { family: "unknown" }, "a review leftover waits for its pull request to close");
  assert.deepEqual(agedFamilyOf(`${DOOMED_PREFIX}x`), { family: "unknown" });
  const root = fresh("aged-excluded");
  const scratchRoot = leftover(root, "claude-1000", { hoursOld: 99, files: 1 });
  const review = leftover(root, "rv-2049-leftover", { hoursOld: 99, files: 1 });
  const wanted = leftover(root, "old.md", { hoursOld: 99 });
  assert.deepEqual(agedPaths(root).map((path) => path.slice(root.length + 1)), ["old.md"]);
  run(root, { families: ["aged"] });
  assert.ok(existsSync(scratchRoot) && existsSync(review));
  assert.equal(existsSync(wanted), false);
});

test("A11-348: without the aged owner a name from no family is still unrecognised, as before", () => {
  const root = fresh("aged-off");
  const verdict = classifyEntry(join(root, "board.json"), root, { openPrs: new Set(), held: new Set(), selfSessions: new Set(), now: NOW });
  assert.deepEqual([verdict.verdict, verdict.family], ["refuse", "unknown"]);
  assert.match(verdict.reason, /unrecognised: no family owns this name/);
});

test("A11-348: a run that names no families never removes an aged entry, however old: the aged family is asked for by name", () => {
  const root = fresh("aged-not-default");
  const old = leftover(root, "agr.log", { hoursOld: 99 });
  const report = run(root);
  assert.ok(existsSync(old));
  assert.equal(report.candidates, 0, "not even walked");
  assert.deepEqual(cliFamilies(["--apply"]), undefined);
});

test("A11-348: an entry on another filesystem than the root is refused, and one whose status cannot be read is too", () => {
  const root = fresh("aged-mount");
  const mount = leftover(root, "mounted", { hoursOld: 99, files: 1 });
  const here = (path: string) => ({ uid: ME, dev: path === root ? 1 : 2 });
  const report = run(root, { families: ["aged"], owner: here });
  assert.ok(existsSync(join(mount, "f0")), "what is mounted there is untouched");
  assert.match(report.refused[0].reason, /^a mount point: it is on another filesystem than the tmp root/);
  const onRoot = run(root, { families: ["aged"], owner: () => ({ uid: ME, dev: 1 }) });
  assert.deepEqual(onRoot.removed, [mount], "the control: the same entry on the root's own device goes");
});

test("A11-348: a process's executable keeps its directory, though the process names the directory nowhere else", () => {
  const root = fresh("aged-exe");
  const server = leftover(root, "server-dir", { hoursOld: 99, files: 1 });
  const proc = procWithProcess();
  symlinkSync(join(server, "f0"), join(proc, "4242", "exe"));
  const report = run(root, { families: ["aged"], procRoot: proc });
  assert.ok(existsSync(server));
  assert.match(report.refused[0].reason, /a running process holds this open/);
});

test("A11-348: young entries sorted ahead of an old one do not use up the reads that reach it", () => {
  const root = fresh("aged-starve");
  for (let i = 0; i < 12; i += 1) leftover(root, `a-young-${i}`, { hoursOld: 1, files: 1 });
  const old = leftover(root, "z-old.log", { hoursOld: 99 });
  const report = run(root, { families: ["aged"], maxExamined: 3 });
  assert.equal(existsSync(old), false, "twelve young entries come first by name, and the old one is still read and removed");
  assert.equal(report.refused.length, 12);
});

test("A11-348: a run stops walking when its wall-clock budget is spent, and the next one takes the rest", () => {
  const root = fresh("aged-clock");
  const old = leftover(root, "agr.log", { hoursOld: 99 });
  const stopped = run(root, { families: ["aged"], maxMs: -1 });
  assert.deepEqual([stopped.examined, existsSync(old)], [0, true]);
  assert.match(formatAppliedReport(stopped), /1 more classified path\(s\) were not looked at/);
  run(root, { families: ["aged"] });
  assert.equal(existsSync(old), false);
});

test("A11-348: a socket table that cannot be read refuses every aged entry, however old, rather than reading as 'no socket is bound'", () => {
  const root = fresh("aged-no-table");
  const old = leftover(root, "qs-AbC123", { hoursOld: 99, files: 1 });
  const noTable = emptyProc();
  rmSync(join(noTable, "net"), { recursive: true });
  assert.equal(processStrings(noTable), "unknown", "the table is part of what 'held' is read from");
  const report = run(root, { families: ["aged"], procRoot: noTable });
  assert.ok(existsSync(old));
  assert.match(report.refused[0].reason, /\/proc could not be listed/);
  assert.deepEqual(processStrings(emptyProc()), [], "the control: a readable, empty table is an empty answer");
});

function runThenRestoreMode(tasks: string, step: ModeStep): void {
  try {
    step();
  } finally {
    chmodSync(tasks, 0o755);
  }
}

test("A11-348: an activity marker that cannot be listed or read makes the age unknown, and the entry is refused", { skip: process.getuid?.() === 0 ? "root reads a mode-000 directory" : false }, () => {
  const root = fresh("aged-unreadable");
  const busy = leftover(root, "session", { hoursOld: 99, files: 1 });
  const tasks = join(busy, "tasks");
  mkdirSync(tasks);
  writeFileSync(join(tasks, "t"), "x");
  const old = new Date(NOW - 99 * HOUR_MS);
  for (const path of [join(tasks, "t"), tasks, busy]) utimesSync(path, old, old);
  chmodSync(tasks, 0o000);
  runThenRestoreMode(tasks, () => {
    assert.equal(newestMtimeMs(busy), "unknown", "the top level reads three days old, but what is in tasks/ cannot be read");
    const report = run(root, { families: ["aged"] });
    assert.ok(existsSync(busy));
    assert.match(report.refused[0].reason, /its newest write time could not be read/);
  });
  assert.equal(newestMtimeMs(busy), old.getTime(), "the control: readable again, the same tree is three days cold");
  run(root, { families: ["aged"] });
  assert.equal(existsSync(busy), false);
});

test("A11-348: a symlink is unlinked, never followed, and a half-removed aged directory is renamed so the next run finishes it", () => {
  const root = fresh("aged-shape");
  const outside = fresh("aged-outside");
  writeFileSync(join(outside, "keep"), "x");
  const link = join(root, "old-link");
  symlinkSync(outside, link);
  const big = leftover(root, "big-scratch", { hoursOld: 99, files: 5 });
  const linkTime = new Date(NOW - 99 * HOUR_MS);
  lutimesSync(link, linkTime, linkTime);
  const first = run(root, { families: ["aged"], maxRemovals: 3 });
  assert.ok(existsSync(join(outside, "keep")), "what the link points at is untouched");
  assert.equal(first.partial.length, 1);
  assert.ok(first.partial[0].includes(DOOMED_PREFIX), "marked, so a later run finds it at any age");
  run(root, { families: ["aged", "doomed"], now: NOW });
  assert.equal(readdirSync(root).filter((name) => name !== "old-link").length, 0);
  assert.equal(existsSync(big), false);
  assert.equal(lstatSync(outside).isDirectory(), true);
});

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
  const entry = leftover(root, "work", { hoursOld: 99, files: 0 });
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
  const file = leftover(root, ".org-sweep-file", { hoursOld: 1 });
  const held = run(root, { families: TIMER_FAMILIES, procRoot: procHolding(entry) });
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
  for (let i = 0; i < 12; i += 1) leftover(root, `error-${i}.log`, { hoursOld: 1 });
  const kept = formatAppliedReport(run(root, { families: ["aged"] }));
  assert.deepEqual(levelsOf(kept), new Set(["info"]));
  leftover(root, "old.log", { hoursOld: 99 });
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
