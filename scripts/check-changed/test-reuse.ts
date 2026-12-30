/**
 * A TEST THAT PASSED IS NOT RUN AGAIN UNTIL SOMETHING IT DEPENDS ON CHANGES (HEY-47).
 *
 * `npm run check:changed` selects against the merge base, so each of a session's runs (a median of nine) repeated every test the whole branch reaches: about 1,000 of 1,500 files, though most had passed
 * on the run before and nothing they import had changed since. This module keeps ONE RECORD PER CHECKOUT, in `node_modules/.cache/check-changed/last-run.json` beside the ESLint and tsc caches: the content of
 * every file `readTree` lists, and the test files that passed against it.
 *
 * REUSE NEVER HAS A SECOND NOTION OF WHAT A TEST DEPENDS ON. The paths that changed since the record are put to `selectTests` itself, the function and import graph that choose the tests, so imports at any depth,
 * named paths, the tree readers, code loaded at run time, opaque data and every FALLBACK root apply to reuse too. A selected test is skipped only when it passed and that selection does not hold it.
 * A record of another Node or format, no record, `--fresh` and `CI` reuse nothing. The record holds the files `readTree` lists and nothing else: git history, the installed tools, `node_modules` under an unchanged lockfile, and the machine
 * are not in it, so a test that passed and depends only on those is not run again until `--fresh`. CI does not run `check:changed` and is the gate: it runs every suite on every push.
 *
 * Which tests a run skips is decided in `plan-reuse.ts`, in the planner's process; this file runs them and keeps the record, and loads no TypeScript (HEY-389).
 *
 * This file is outside `scripts/rstest/` on purpose: a change there makes `check:changed` fall back to the whole suite (HEY-54 kept `selection-bench.ts` outside it for the same reason).
 */
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import { compareCodeUnits } from "../../src/lib/code-unit-order.ts";
import { checkCacheDirectory } from "../../src/lib/test-runs/check-stamp.ts";
import { isRunRefused, markPathOf } from "../../src/test-host/run-refusal.ts";
import type { TestSelection } from "../rstest/index.types.ts";
import type { HeldRun, ReportEntry, ReportFile, ReportSummary, ReusePlan, ReuseRecord, ReuseRunInput, RunWork, SaveRunInput, SelectedTests } from "./test-reuse.types.ts";

/** The version of the record's shape: a record of another version is not read. */
export const RECORD_FORMAT = 2;
export { SUMMARY_REPORT_ENV } from "../../src/test-host/run-refusal.ts";
const UNREADABLE = "unreadable";
/** The most files without a result one line names, as the toolchain's verdict line does. */
const NAMED_FILES_CAP = 20;
/** The permission bits a test can tell apart: a file that is executable is not the same file as one that is not. */
const EXECUTABLE_BITS = 0o111;

/**
 * Run the tests of `arguments_` (its `selection`) that are not reused (all of the suite when it fell back and nothing is reused) through its `run`, in the checkout at its `root`. A run that finished leaves the record the
 * next run reuses from; one that was killed, or left no report, leaves the old record as it was. A run that exits 0 and has no result for a file it was asked to run is not a pass (HEY-577): it answers 1 and `say`s why. Answers the exit status.
 */
export function runWithReuse(arguments_: ReuseRunInput): number {
  const { root, reuse } = arguments_;
  const work = workOf(arguments_.selection, reuse);
  if (work.kind === "nothing") return skipRun(root, reuse);
  const summaryPath = reserveSummaryPath(root);
  const files = work.kind === "suite" ? [] : work.files;
  const exitStatus = heldToItsFiles({ status: arguments_.run(files, summaryPath), files, summaryPath, say: arguments_.say });
  if (reuse?.writes === true) didSaveRun({ root, reuse, exitStatus, summaryPath });
  else removeReport(summaryPath);
  return exitStatus ?? 1;
}

/** The exit status of a run that ended with `status` and was asked for `files` (the whole suite when there are none): 1 in place of a 0 that the report at `summaryPath` does not bear out, after `say`ing why. */
function heldToItsFiles({ status, files, summaryPath, say }: HeldRun): number | null {
  if (status !== 0) return status;
  const verdict = unfinishedVerdict(textOf(summaryPath), files);
  if (verdict === null) return status;
  say(verdict);
  return 1;
}

/** The red line for a run that exited 0 with the report `text` and was asked for `files`, or null when the report has a result for each. A whole-suite run names no file, so it needs only a report. */
export function unfinishedVerdict(text: string, files: readonly string[]): string | null {
  const reported = readReport(text)?.reported;
  if (reported === undefined) return "VERDICT fail: the run exited 0 and left no report of its test files, so it is not a pass";
  const missing = files.filter((file) => !reported.includes(file));
  if (missing.length === 0) return null;
  const more = missing.length - NAMED_FILES_CAP;
  const named = `${missing.slice(0, NAMED_FILES_CAP).join(", ")}${more > 0 ? ` and ${more} more` : ""}`;
  return `VERDICT fail: ${missing.length} of ${files.length} file${files.length === 1 ? "" : "s"} ${missing.length === 1 ? "has" : "have"} no result: ${named}`;
}

/** What `selection` leaves to run once `reuse` has skipped what it may. */
function workOf(selection: TestSelection, reuse: ReusePlan | undefined): RunWork {
  if (reuse === undefined) return selection.kind === "selected" ? filesOrNothing(namedBy(selection)) : { kind: "suite" };
  if (selection.kind === "fallback" && reuse.reused.length === 0) return { kind: "suite" };
  return filesOrNothing(reuse.run);
}

const filesOrNothing = (files: string[]): RunWork => (files.length === 0 ? { kind: "nothing" } : { kind: "files", files });

/** A run of the checkout at `root` with nothing to run finished all the same: the record of `reuse` moves to the tree as it is now, and the output says why no test ran. */
function skipRun(root: string, reuse: ReusePlan | undefined): number {
  if (reuse === undefined) return 0;
  if (reuse.writes) didWriteRecord(root, reuse, []);
  if (reuse.reused.length > 0) console.log(`nothing to run: all ${reuse.reused.length} selected tests passed in the last run, and nothing they depend on changed since`);
  return 0;
}

/** The path in the checkout at `root` that this process asks rstest to write its report to, in a directory that exists and with no report or refusal mark of an earlier process of the same number left in it. One per process, so two runs in a checkout do not read each other's. */
function reserveSummaryPath(root: string): string {
  mkdirSync(reuseDirectory(root), { recursive: true });
  const path = join(reuseDirectory(root), `summary-${process.pid}.json`);
  removeReport(path);
  return path;
}

/** Remove the report at `summaryPath` and the mark a guard left beside it. */
function removeReport(summaryPath: string): void {
  for (const path of [summaryPath, markPathOf(summaryPath)]) rmSync(path, { force: true });
}

/** The directory beside the ESLint and tsc caches that holds the record, in the checkout at `root`. */
export const reuseDirectory = checkCacheDirectory;

/** Where the record of the checkout at `root` is. */
export const recordPathOf = (root: string): string => join(reuseDirectory(root), "last-run.json");

/**
 * Keep what the run in the `root` of `arguments_` learned, in place of the record. Only a run that finished and left a report that can be read writes one: its `exitStatus` is null when rstest was killed. The new
 * record holds the tree as the run's `reuse` saw it before any test ran, the tests nothing since the last record reaches (except those that ran again), and the files that passed. A failed test is not
 * a pass, so it runs next time. A guard of the runner (a temporary-directory leak, a write to the live host, a file over the spawn limit) fails the run and not a file, so the report calls the refused file passed: a run
 * that a guard marked (`src/test-host/run-refusal.ts`), or that failed with no failed file, adds no pass, and neither does one in which a file the run read changed while it ran. Returns whether the record was
 * written. The report at its `summaryPath` is removed, and the mark with it.
 */
export function didSaveRun(arguments_: SaveRunInput): boolean {
  const report = arguments_.exitStatus === null ? null : readReport(textOf(arguments_.summaryPath));
  const isRefused = isRunRefused(arguments_.summaryPath, arguments_.root);
  removeReport(arguments_.summaryPath);
  if (report === null || didTreeChangeDuring(arguments_.root, arguments_.reuse)) return false;
  const isFailureInFilesOnly = !isRefused && report.failed > 0;
  return didWriteRecord(arguments_.root, arguments_.reuse, isFailureInFilesOnly || arguments_.exitStatus === 0 ? report.passed : []);
}

/** Whether a file the run in `root` hashed before it ran (the `hashes` of `reuse`) has other content now. */
function didTreeChangeDuring(root: string, reuse: ReusePlan): boolean {
  return changedBetween(reuse.hashes, hashFiles(root, Object.keys(reuse.hashes))).length > 0;
}

/** Write the record for `reuse` with `passed` among its passes, in the checkout at `root`; false when the disk refuses, which does not fail a run. */
function didWriteRecord(root: string, reuse: ReusePlan, passed: readonly string[]): boolean {
  try {
    writeRecord(root, recordAfter(reuse, passed));
    return true;
  } catch {
    return false;
  }
}

/** The record after a run of `reuse` in which `passed` files passed. */
function recordAfter(reuse: ReusePlan, passed: readonly string[]): ReuseRecord {
  const ran = new Set(reuse.run);
  const kept = reuse.untouched.filter((file) => !ran.has(file));
  return { format: RECORD_FORMAT, node: reuse.node, hashes: reuse.hashes, passed: [...new Set([...kept, ...passed])].toSorted(compareCodeUnits) };
}

/** Write `record` into the checkout at `root` whole or not at all: to a temporary file in the same directory, then a rename. */
export function writeRecord(root: string, record: ReuseRecord): void {
  const target = recordPathOf(root);
  const temporary = `${target}.${process.pid}.tmp`;
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(temporary, JSON.stringify(record));
  renameSync(temporary, target);
}

const textOf = (path: string): string => {
  try {
    return readFileSync(path, "utf8");
  } catch {
    return "";
  }
};

/** What a run's report in `text` says: the test files that passed or had nothing to run (skipped or todo), and how many had any other status. Null when it cannot be read. */
export function readReport(text: string): ReportSummary | null {
  try {
    return summarise((JSON.parse(text) as ReportFile).files);
  } catch {
    return null;
  }
}

const NOTHING_FAILED = new Set(["pass", "skip", "todo"]);

const summarise = (files: unknown): ReportSummary | null => {
  if (!Array.isArray(files)) return null;
  const entries = files.filter((file): file is ReportEntry => typeof file?.testPath === "string");
  const passed = entries.filter((file) => NOTHING_FAILED.has(String(file.status))).map((file) => file.testPath);
  return { passed, failed: entries.length - passed.length, reported: entries.map((file) => file.testPath) };
};

/** The record in the checkout at `root`, or null when there is none, it cannot be read, or it is of another format. */
export function readRecord(root: string): ReuseRecord | null {
  try {
    const text = readFileSync(recordPathOf(root), "utf8");
    return validRecord(JSON.parse(text));
  } catch {
    return null;
  }
}

function validRecord(value: unknown): ReuseRecord | null {
  const record = value as Partial<ReuseRecord> | null;
  const isValid = typeof record === "object" && record !== null && record.format === RECORD_FORMAT && typeof record.node === "string";
  return isValid && isStringMap(record.hashes) && isStringList(record.passed) ? (record as ReuseRecord) : null;
}

const isStringMap = (value: unknown): boolean => typeof value === "object" && value !== null && !Array.isArray(value) && Object.values(value).every((entry) => typeof entry === "string");
const isStringList = (value: unknown): boolean => Array.isArray(value) && value.every((entry) => typeof entry === "string");

/** The SHA-1 of the content and the executable bits of each of `paths` (repo-relative) under `root`. A file that cannot be read is hashed as unreadable, so it counts as changed whenever it is read again. */
export function hashFiles(root: string, paths: readonly string[]): Record<string, string> {
  return Object.fromEntries(paths.map((path) => [path, hashOf(join(root, path))]));
}

function hashOf(file: string): string {
  try {
    return createHash("sha1").update(readFileSync(file)).update(String(statSync(file).mode & EXECUTABLE_BITS)).digest("hex");
  } catch {
    return UNREADABLE;
  }
}

/** The test files the `selection` names, when it did not fall back. */
export const namedBy = (selection: SelectedTests): string[] => selection.tests.map((test) => test.file);

/** Every path whose content differs between `before` and `after`, plus every path added or deleted. A path that is unreadable now is always changed. Sorted. */
export function changedBetween(before: Readonly<Record<string, string>>, after: Readonly<Record<string, string>>): string[] {
  const paths = new Set([...Object.keys(before), ...Object.keys(after)]);
  return [...paths].filter((path) => before[path] !== after[path] || after[path] === UNREADABLE).toSorted(compareCodeUnits);
}

/** The line that says what was reused, after the `tests: N of M: <rule>` line, for the plan `reuse`. */
export function describeReuse(reuse: ReusePlan): string {
  const total = reuse.reused.length + reuse.run.length;
  if (reuse.reason !== null) return `reused: 0 of ${total}: ${reuse.reason}; ${total} to run`;
  return `reused: ${reuse.reused.length} of ${total} passed in the last run and nothing they depend on changed since; ${reuse.run.length} to run (--fresh runs all ${total})`;
}
