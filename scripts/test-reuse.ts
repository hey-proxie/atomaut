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
 * This file is outside `scripts/rstest/` on purpose: a change there makes `check:changed` fall back to the whole suite (HEY-54 kept `selection-bench.ts` outside it for the same reason).
 */
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { checkCacheDirectory } from "../src/lib/check-stamp.ts";
import type { ImporterMap, SourceText } from "./rstest/import-graph.ts";
import { selectTests, type TestSelection } from "./rstest/select-tests.ts";

/** The version of the record's shape: a record of another version is not read. */
export const RECORD_FORMAT = 1;
/** The environment variable the toolchain's rstest config reads for a second JSON report of the run, at a path the caller names. */
export const SUMMARY_REPORT_ENV = "A11Y_RSTEST_SUMMARY_FILE";
const UNREADABLE = "unreadable";
/** The permission bits a test can tell apart: a file that is executable is not the same file as one that is not. */
const EXECUTABLE_BITS = 0o111;

/** What the last finished run knew: the content of every file of the tree, and the test files known to pass against it. */
export interface ReuseRecord { format: number; node: string; hashes: Record<string, string>; passed: string[] }

/** What a selection reads of the checkout (`readTree` in `check-changed.ts`). */
export interface ReuseTree { testFiles: readonly string[]; sources: readonly SourceText[]; importers: ImporterMap }

/** What one run decided about reuse before it ran anything. */
export interface ReusePlan {
  /** The tests the selection holds that are skipped. */
  reused: string[];
  /** The tests the selection holds that run. */
  run: string[];
  /** Why nothing is reused, or null when reuse was possible. */
  reason: string | null;
  /** The content hash of every file as this run saw it, before any test ran. */
  hashes: Record<string, string>;
  /** The tests that passed against the last record and that nothing since reaches: what the next record keeps. */
  untouched: string[];
  node: string;
  /** False when the run leaves no record (CI is set). */
  writes: boolean;
}

/** What `planReuse` needs: the selection and the tree it was made over, the last record, the tree's hashes now, and the run's switches. */
export interface ReuseInputs {
  selection: TestSelection;
  tree: ReuseTree;
  record: ReuseRecord | null;
  hashes: Record<string, string>;
  fresh: boolean;
  env: NodeJS.ProcessEnv;
  node: string;
}

/** Runs rstest on `files` (every test of the suite when there are none), asking it for its report at `summaryPath` when there is one. Answers its exit status, or null when it was killed. */
export type RstestRunner = (files: readonly string[], summaryPath: string | null) => number | null;

type Work = { kind: "nothing" } | { kind: "suite" } | { kind: "files"; files: string[] };

/**
 * Run the tests of `args` (its `selection`) that are not reused (all of the suite when it fell back and nothing is reused) through its `run`, in the checkout at its `root`. A run that finished leaves the record the
 * next run reuses from; one that was killed, or left no report, leaves the old record as it was. Answers the exit status.
 */
export function runWithReuse(args: { root: string; selection: TestSelection; reuse: ReusePlan | undefined; run: RstestRunner }): number {
  const { root, reuse } = args;
  const work = workOf(args.selection, reuse);
  if (work.kind === "nothing") return skipRun(root, reuse);
  const summaryPath = reuse?.writes === true ? reserveSummaryPath(root) : null;
  const status = args.run(work.kind === "suite" ? [] : work.files, summaryPath);
  if (reuse !== undefined && summaryPath !== null) saveRun({ root, reuse, exitStatus: status, summaryPath });
  return status ?? 1;
}

/** What `selection` leaves to run once `reuse` has skipped what it may. */
function workOf(selection: TestSelection, reuse: ReusePlan | undefined): Work {
  if (reuse === undefined) return selection.kind === "selected" ? filesOrNothing(namedBy(selection)) : { kind: "suite" };
  if (selection.kind === "fallback" && reuse.reused.length === 0) return { kind: "suite" };
  return filesOrNothing(reuse.run);
}

const filesOrNothing = (files: string[]): Work => (files.length === 0 ? { kind: "nothing" } : { kind: "files", files });

/** A run of the checkout at `root` with nothing to run finished all the same: the record of `reuse` moves to the tree as it is now, and the output says why no test ran. */
function skipRun(root: string, reuse: ReusePlan | undefined): number {
  if (reuse === undefined) return 0;
  if (reuse.writes) tryToSave(root, reuse, []);
  if (reuse.reused.length > 0) console.log(`nothing to run: all ${reuse.reused.length} selected tests passed in the last run, and nothing they depend on changed since`);
  return 0;
}

/** The path in the checkout at `root` that this process asks rstest to write its report to, in a directory that exists and with no report of an earlier process of the same number left in it. One per process, so two runs in a checkout do not read each other's. */
function reserveSummaryPath(root: string): string {
  mkdirSync(reuseDirectory(root), { recursive: true });
  const path = join(reuseDirectory(root), `summary-${process.pid}.json`);
  rmSync(path, { force: true });
  return path;
}

/** The directory beside the ESLint and tsc caches that holds the record, in the checkout at `root`. */
export const reuseDirectory = checkCacheDirectory;

/** Where the record of the checkout at `root` is. */
export const recordPathOf = (root: string): string => join(reuseDirectory(root), "last-run.json");

/**
 * Keep what the run in the `root` of `args` learned, in place of the record. Only a run that finished and left a report that can be read writes one: its `exitStatus` is null when rstest was killed. The new
 * record holds the tree as the run's `reuse` saw it before any test ran, the tests nothing since the last record reaches (except those that ran again), and the files that passed. A failed test is not
 * a pass, so it runs next time. A run that failed with no failed file (a guard of the runner, such as a temporary-directory leak or a write to the live host, fails the run and not a file) adds no pass, and
 * neither does one in which a file the run read changed while it ran. Returns whether the record was written. The report at its `summaryPath` is removed.
 */
export function saveRun(args: { root: string; reuse: ReusePlan; exitStatus: number | null; summaryPath: string }): boolean {
  const report = args.exitStatus === null ? null : readReport(textOf(args.summaryPath));
  rmSync(args.summaryPath, { force: true });
  if (report === null || treeChangedDuring(args.root, args.reuse)) return false;
  return tryToSave(args.root, args.reuse, args.exitStatus === 0 || report.failed > 0 ? report.passed : []);
}

/** Whether a file the run in `root` hashed before it ran (the `hashes` of `reuse`) has other content now. */
function treeChangedDuring(root: string, reuse: ReusePlan): boolean {
  return changedBetween(reuse.hashes, hashFiles(root, Object.keys(reuse.hashes))).length > 0;
}

/** Write the record for `reuse` with `passed` among its passes, in the checkout at `root`; false when the disk refuses, which does not fail a run. */
function tryToSave(root: string, reuse: ReusePlan, passed: readonly string[]): boolean {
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
  return { format: RECORD_FORMAT, node: reuse.node, hashes: reuse.hashes, passed: [...new Set([...kept, ...passed])].sort() };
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
export function readReport(text: string): { passed: string[]; failed: number } | null {
  try {
    return summarise((JSON.parse(text) as { files?: unknown }).files);
  } catch {
    return null;
  }
}

const NOTHING_FAILED = new Set(["pass", "skip", "todo"]);

const summarise = (files: unknown): { passed: string[]; failed: number } | null => {
  if (!Array.isArray(files)) return null;
  const entries = files.filter((file): file is { testPath: string; status?: unknown } => typeof file?.testPath === "string");
  const passed = entries.filter((file) => NOTHING_FAILED.has(String(file.status))).map((file) => file.testPath);
  return { passed, failed: entries.length - passed.length };
};

/** The record in the checkout at `root`, or null when there is none, it cannot be read, or it is of another format. */
export function readRecord(root: string): ReuseRecord | null {
  try {
    return validRecord(JSON.parse(readFileSync(recordPathOf(root), "utf8")));
  } catch {
    return null;
  }
}

function validRecord(value: unknown): ReuseRecord | null {
  const record = value as Partial<ReuseRecord> | null;
  const valid = typeof record === "object" && record !== null && record.format === RECORD_FORMAT && typeof record.node === "string";
  return valid && isStringMap(record.hashes) && isStringList(record.passed) ? (record as ReuseRecord) : null;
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

/**
 * Which of the tests the `selection` of `inputs` holds this run may skip. Its `record` is what the last finished run left, its `hashes` the content of the tree now, and its `tree` the one the
 * selection was made over. A record of another Node or format, a missing one, `--fresh` and CI reuse nothing; a change since the record that makes the suite fall back reuses nothing either, and says so.
 */
export function planReuse(inputs: ReuseInputs): ReusePlan {
  const { untouched, reason } = untouchedSince(inputs);
  const stale = reason ?? (inputs.fresh ? "--fresh" : null);
  const skippable = new Set(stale === null ? untouched : []);
  const candidates = candidatesOf(inputs.selection, inputs.tree);
  const reused = candidates.filter((file) => skippable.has(file));
  return { reused, run: candidates.filter((file) => !skippable.has(file)), reason: stale, hashes: inputs.hashes, untouched, node: inputs.node, writes: !isCi(inputs.env) };
}

/** The tests of the record of `inputs` that nothing changed since reaches, or why the record cannot be read. */
function untouchedSince(inputs: ReuseInputs): { untouched: string[]; reason: string | null } {
  const { record, tree, hashes } = inputs;
  const refused = refusal(inputs);
  if (refused !== null || record === null) return { untouched: [], reason: refused };
  const delta = changedBetween(record.hashes, hashes);
  const reached = reachedSince(delta, tree);
  if (reached === null) return { untouched: [], reason: `a path that makes the whole suite run changed since the last run (${namedFew(delta)})` };
  return { untouched: record.passed.filter((file) => !reached.has(file)), reason: null };
}

/** The first three of `paths`, and how many more there are. */
const namedFew = (paths: readonly string[]): string => `${paths.slice(0, 3).join(", ")}${paths.length > 3 ? `, and ${paths.length - 3} more` : ""}`;

/** Why `inputs` may not read the record at all, or null when it may. */
function refusal(inputs: ReuseInputs): string | null {
  if (isCi(inputs.env)) return "CI is set: it runs every suite";
  if (inputs.record === null) return "no record of an earlier run in this checkout";
  return inputs.record.node === inputs.node ? null : `the last run used Node ${inputs.record.node}, this one ${inputs.node}`;
}

const isCi = (env: NodeJS.ProcessEnv): boolean => env.CI !== undefined && env.CI !== "" && env.CI !== "false";

/** The files `selection` holds to run: the ones it names, or every test of `tree`'s suite when it fell back. */
const candidatesOf = (selection: TestSelection, tree: ReuseTree): string[] => (selection.kind === "selected" ? namedBy(selection) : [...tree.testFiles]);

/** The test files the `selection` names, when it did not fall back. */
const namedBy = (selection: Extract<TestSelection, { kind: "selected" }>): string[] => selection.tests.map((test) => test.file);

/** Every path whose content differs between `before` and `after`, plus every path added or deleted. A path that is unreadable now is always changed. Sorted. */
export function changedBetween(before: Readonly<Record<string, string>>, after: Readonly<Record<string, string>>): string[] {
  const paths = new Set([...Object.keys(before), ...Object.keys(after)]);
  return [...paths].filter((path) => before[path] !== after[path] || after[path] === UNREADABLE).sort();
}

/** The tests that `selectTests` finds for the paths in `delta` over `tree`, or null when they would make the whole suite run. */
function reachedSince(delta: readonly string[], tree: ReuseTree): Set<string> | null {
  const selection = selectTests({ changed: delta, testFiles: tree.testFiles, importers: tree.importers, sources: tree.sources });
  return selection.kind === "selected" ? new Set(namedBy(selection)) : null;
}

/** The line that says what was reused, after the `tests: N of M: <rule>` line, for the plan `reuse`. */
export function describeReuse(reuse: ReusePlan): string {
  const total = reuse.reused.length + reuse.run.length;
  if (reuse.reason !== null) return `reused: 0 of ${total}: ${reuse.reason}; ${total} to run`;
  return `reused: ${reuse.reused.length} of ${total} passed in the last run and nothing they depend on changed since; ${reuse.run.length} to run (--fresh runs all ${total})`;
}
