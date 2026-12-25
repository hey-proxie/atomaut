/**
 * `node scripts/selection-bench.ts [--refs <file> | --merges <n> [--skip <n>] | --must-select <file>] [--base <ref>]`: how much of the suite `check:changed` selects, read from the import graph and never by running a test (HEY-54).
 *
 * With no `--refs`, every module of `src/` and `plugins/` is changed alone, as a whole file since no old text stands for it, and the spread of the selections is printed. With `--refs <file>` (one git ref a line), each ref is selected
 * for as `check:changed` would on that branch: its diff against its merge base with `origin/main`, over its own tree. A fallback counts as the whole suite.
 * With `--merges <n>`, the last `n` first-parent merges of the base (`origin/main`, else `main`, or `--base <ref>`) are replayed: each merge's diff against its first parent is selected for over the
 * checkout's own tree, and the median share of the suite is printed over all `n` and over those that did not fall back (HEY-154). It is how to read the median HEY-54's check asks for.
 * `--skip <n>` leaves out the newest `n`, so that an older window can be measured.
 * With `--must-select <file>` (`<sha> <test file>` a line, a test CI saw fail for that commit), each sha's change is selected for over its own tree, and every test that is not selected is printed:
 * `missed: K of N`, and exit code 1 when K is above 0. A sha's change is what it added to the base: against its first parent on the base's first-parent line, else since it left the base before the
 * merge that brought it in.
 * It has no selection logic of its own, and it takes no suite slot: it loads no test and starts none.
 *
 * @module
 */
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { describeSelection } from "./check-changed.ts";
import { changedSince, type CheckPlan, mergeBaseOf, planChecksIn, readTree, textsAt } from "./check-plan.ts";
import { isEntryScript } from "./lint-cache.ts";
import { type BenchGit, planGitCli } from "./plan-git.ts";
import { fallbackReasonFor, selectTests, type TestSelection } from "./rstest/select-tests.ts";

const DEFAULT_BRANCHES = ["origin/main", "main"] as const;
const SHORT_SHA = 9;
const MODULE = /^(src|plugins)\/.*\.(ts|tsx|mjs|js)$/;
const PERCENT = 100;
const MEDIAN = 0.5;
const QUARTER = 0.25;
const THREE_QUARTERS = 0.75;
const NINE_TENTHS = 0.9;
const LARGE_SHARE = 0.2;
const HALF_SHARE = 0.5;

/** The spread of the selections: how many of the `suite`'s test files each of `changes` changes selects. */
export interface Spread { suite: number; changes: number; p25: number; median: number; p75: number; p90: number; floor: number; overFifth: number; overHalf: number }

/** What one branch's `check:changed` would select: the number, the suite it is out of, and the line that run prints. */
export interface RefSelection { ref: string; selected: number; suite: number; line: string; fellBack: boolean }

/** `--refs <file>`, `--merges <n>` and `--base <ref>`, as given. */
export interface BenchOptions { refs?: string; merges?: number; skip?: number; mustSelect?: string; base?: string }

const USAGE = "usage: node scripts/selection-bench.ts [--refs <file of git refs, one a line> | --merges <n> [--skip <n>] | --must-select <file of `<sha> <test file>` lines>] [--base <ref>]";

/** The CLI, over the checkout at `root`, asking `git`. Exit code 2 for an `argv` it does not take, and for a file that names nothing; 1 when a test that must be selected is not. */
export function main(argv: readonly string[], root: string, git: BenchGit = planGitCli): number {
  const options = parseBenchArguments(argv);
  const file = options?.refs ?? options?.mustSelect;
  const lines = file === undefined ? null : readRefs(file);
  if (options === null || lines?.length === 0) {
    console.error(USAGE);
    return 2;
  }
  if (options.mustSelect !== undefined) return reportMustSelect(root, lines as string[], { base: options.base, git });
  console.log(describeRun(options, lines, { root, git }).join("\n"));
  return 0;
}

/** Print what of `musts` is missed in the checkout at `root`, against the branch `against` names, and answer the exit code. */
function reportMustSelect(root: string, musts: readonly string[], against: Against): number {
  const { report, missed } = measureMustSelect(root, musts, against);
  console.log(report.join("\n"));
  return missed === 0 ? 0 : 1;
}

/** The lines the CLI prints for `options` over the checkout `at` names, `refs` being the contents of the `--refs` file when one was given. */
function describeRun(options: BenchOptions, refs: readonly string[] | null, at: { root: string; git: BenchGit }): string[] {
  const { root, git } = at;
  if (options.merges !== undefined) return describeMerges(measureMerges(root, { count: options.merges, skip: options.skip, base: options.base, git }));
  return refs === null ? describeSpread(measureModules(root, git)) : describeRefs(measureRefs(root, refs, { base: options.base, git }));
}

const WHOLE_NUMBER = /^[1-9]\d{0,5}$/;

/** The options in `argv`: one of `--refs`, `--merges` and `--must-select` at most, `--skip` only beside `--merges`, and `--base` only beside one of the three. Null for anything else. */
export function parseBenchArguments(argv: readonly string[]): BenchOptions | null {
  const values = parseValues(argv);
  if (values === null) return null;
  const { merges, skip, "must-select": mustSelect, ...rest } = values;
  const modes = [rest.refs, merges, mustSelect].filter((mode) => mode !== undefined).length;
  const countsFit = [merges, skip].every((count) => count === undefined || WHOLE_NUMBER.test(count));
  const modeFits = modes <= 1 && (skip === undefined || merges !== undefined) && (rest.base === undefined || modes === 1);
  if (!countsFit || !modeFits) return null;
  return { ...rest, ...(merges === undefined ? {} : { merges: Number(merges) }), ...(skip === undefined ? {} : { skip: Number(skip) }), ...(mustSelect === undefined ? {} : { mustSelect }) };
}

/** The flags of `argv` as the strings they were given, or null for one this tool does not take. */
function parseValues(argv: readonly string[]): { refs?: string; merges?: string; skip?: string; "must-select"?: string; base?: string } | null {
  try {
    const string = { type: "string" } as const;
    return parseArgs({ args: [...argv], options: { refs: string, merges: string, skip: string, "must-select": string, base: string } }).values;
  } catch {
    return null;
  }
}

const readRefs = (path: string): string[] => readFileSync(path, "utf8").split("\n").map((line) => line.trim()).filter(Boolean);

/** The lines for the module `spread`. */
export function describeSpread(spread: Spread): string[] {
  const of = (count: number): string => `${count} (${percent(count, spread.suite)})`;
  return [
    `suite: ${spread.suite} test files; ${spread.changes} modules, each changed alone`,
    `selected: p25 ${of(spread.p25)}, median ${of(spread.median)}, p75 ${of(spread.p75)}, p90 ${of(spread.p90)}`,
    `floor (the smallest selection): ${of(spread.floor)}`,
    `modules selecting over ${LARGE_SHARE * PERCENT}% of the suite: ${spread.overFifth}; over ${HALF_SHARE * PERCENT}%: ${spread.overHalf}`,
  ];
}

const percent = (count: number, suite: number): string => `${((count / suite) * PERCENT).toFixed(1)}%`;

/** Change each module of the checkout at `root` alone, asking `git`. One the graph cannot judge (a fixture, a config) falls back whatever the rule, and is left out. */
export function measureModules(root: string, git: BenchGit = planGitCli): Spread {
  const { present, testFiles, sources, importers } = readTree(root, git);
  const tests = new Set(testFiles);
  const modules = present.filter((path) => MODULE.test(path) && !tests.has(path) && fallbackReasonFor(path) === null);
  const counts = modules.map((path) => selectedCount(selectTests({ changed: [path], testFiles, importers, sources }), testFiles.length));
  return spreadOf(counts, testFiles.length);
}

/** How many test files `selection` runs: a fallback runs the whole `suite`. */
const selectedCount = (selection: TestSelection, suite: number): number => (selection.kind === "fallback" ? suite : selection.tests.length);

/** The spread of `counts`, each the number of tests one change selects out of `suite`. */
export function spreadOf(counts: readonly number[], suite: number): Spread {
  const over = (share: number): number => counts.filter((count) => count > share * suite).length;
  return {
    suite, changes: counts.length,
    p25: quantile(counts, QUARTER), median: quantile(counts, MEDIAN), p75: quantile(counts, THREE_QUARTERS), p90: quantile(counts, NINE_TENTHS),
    floor: Math.min(...counts), overFifth: over(LARGE_SHARE), overHalf: over(HALF_SHARE),
  };
}

/** A line per ref of `selections`, then the median share of the suite across them. */
export function describeRefs(selections: readonly RefSelection[]): string[] {
  const median = quantile(selections.map((selection) => selection.selected / selection.suite), MEDIAN);
  return [...selections.map((selection) => `${selection.ref}: ${selection.line}`), `median share over ${selections.length} refs: ${(median * PERCENT).toFixed(1)}%`];
}

/** The `fraction` quantile of `values` by nearest rank: the smallest value with at least that fraction of them at or under it. */
export function quantile(values: readonly number[], fraction: number): number {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.max(0, Math.ceil(fraction * sorted.length) - 1)];
}

/** The branch the selections are measured against, when the caller names one, and what answers for git. */
export interface Against { base?: string; git?: BenchGit }

/** Each of `refs` of the checkout at `root` selected for over its own tree. The `base` of `against` stands in for the default branch, and its `git` answers. */
export function measureRefs(root: string, refs: readonly string[], against: Against = {}): RefSelection[] {
  const { base, git = planGitCli } = against;
  return inScratchClone({ root, git }, (clone) => refs.map((ref) => {
    const head = git.commitOf(root, ref);
    const { tests, suite } = planAt({ clone, git }, head, mergeBaseOf(root, base, { head, git }));
    return refSelection(ref, tests, suite);
  }));
}

/** Run `body` with a scratch clone of the checkout `of` names, so that the checkout is left as it is. */
function inScratchClone<T>(of: { root: string; git: BenchGit }, body: (clone: string) => T): T {
  const clone = mkdtempSync(join(tmpdir(), "selection-bench-"));
  try {
    of.git.cloneInto(of.root, clone);
    return body(clone);
  } finally {
    rmSync(clone, { recursive: true, force: true });
  }
}

/** What the change from `from` to `head` selects, with the tree of `head` checked out in the `clone` of `at`. */
function planAt(at: { clone: string; git: BenchGit }, head: string, from: string): CheckPlan {
  const { clone, git } = at;
  git.checkoutDetached(clone, head);
  return planChecksIn(readTree(clone, git), from, changedSince(clone, from, git));
}

/** Which of the `<sha> <test file>` lines of `musts` the selection for that sha in the checkout at `root` leaves out, as the lines to print and their number; the `base` of `against` is where the shas went. */
export function measureMustSelect(root: string, musts: readonly string[], against: Against = {}): { report: string[]; missed: number } {
  const { git = planGitCli } = against;
  const head = against.base ?? defaultBranchOf(root, git);
  const misses = inScratchClone({ root, git }, (clone) => [...byCommit(musts)].flatMap(([sha, files]) => missedAt({ root, clone, head, git }, sha, files)));
  return { report: [...misses, `missed: ${misses.length} of ${musts.length}`], missed: misses.length };
}

/** The test files `musts` names for each sha. */
function byCommit(musts: readonly string[]): Map<string, string[]> {
  const wanted = new Map<string, string[]>();
  for (const [sha, file] of musts.map((line) => line.split(/\s+/))) wanted.set(sha, [...(wanted.get(sha) ?? []), file]);
  return wanted;
}

/** A line for each of `files` the selection for `sha` leaves out, with its tree checked out in the `clone` of `at`; its `head` is the branch the sha went to in the checkout at its `root`. */
function missedAt(at: { root: string; clone: string; head: string; git: BenchGit }, sha: string, files: readonly string[]): string[] {
  const commit = at.git.commitOf(at.root, sha);
  const { tests } = planAt(at, commit, startOf(at, commit, at.head));
  if (tests.kind === "fallback") return [];
  const chosen = new Set(tests.tests.map((test) => test.file));
  return files.filter((file) => !chosen.has(file)).map((file) => `missed ${sha}: ${file}`);
}

/** Where the change that `commit` of the checkout `of` names is part of started, `base` being the branch it went to. */
function startOf(of: { root: string; git: BenchGit }, commit: string, base: string): string {
  const { root, git } = of;
  if (git.firstParentLine(root, base).includes(commit)) return `${commit}^1`;
  const merge = git.mergesSince(root, { commit, base }).find((each) => isAncestor(of, commit, each));
  return mergeBaseOf(root, merge === undefined ? base : `${merge}^1`, { head: commit, git });
}

const isAncestor = ({ root, git }: { root: string; git: BenchGit }, ancestor: string, of: string): boolean => mergeBaseOf(root, ancestor, { head: of, git }) === ancestor;

/** What `tests` selects of the `suite`, named `ref`. */
function refSelection(ref: string, tests: TestSelection, suite: number): RefSelection {
  return { ref, suite, selected: selectedCount(tests, suite), line: describeSelection(tests, suite), fellBack: tests.kind === "fallback" };
}

/** `count` first-parent merges of `base` (`origin/main`, else `main`) in the checkout at `root`, newest first after `skip` of them, each selected for as `check:changed` would on its own diff over the checkout's tree. `git` answers. */
export function measureMerges(root: string, { count, skip = 0, base, git = planGitCli }: { count: number; skip?: number; base?: string; git?: BenchGit }): RefSelection[] {
  const tree = readTree(root, git);
  return git.merges(root, { count, skip, base: base ?? defaultBranchOf(root, git) }).map((merge) => {
    const changed = git.namesBetween(root, `${merge}^1`, merge);
    const { tests, suite } = planChecksIn({ ...tree, newTexts: textsAt(tree, merge, changed) }, `${merge}^1`, changed);
    return refSelection(merge.slice(0, SHORT_SHA), tests, suite);
  });
}

function defaultBranchOf(root: string, git: BenchGit): string {
  const head = DEFAULT_BRANCHES.find((branch) => git.isCommit(root, branch));
  if (head === undefined) throw new Error(`no base: none of ${DEFAULT_BRANCHES.join(", ")} is a commit here. Pass --base <ref>.`);
  return head;
}

/** A line per merge of `selections`, then the median share of the suite over all of them (a fallback counts as the whole suite) and over those that did not fall back. */
export function describeMerges(selections: readonly RefSelection[]): string[] {
  const medianOf = (of: readonly RefSelection[]): string => (of.length === 0 ? "none" : `${(quantile(of.map((selection) => selection.selected / selection.suite), MEDIAN) * PERCENT).toFixed(1)}%`);
  const without = selections.filter((selection) => !selection.fellBack);
  return [
    ...selections.map((selection) => `${selection.ref}: ${selection.line}`),
    `median share over ${selections.length} merges: ${medianOf(selections)}`,
    `median share over the ${without.length} that did not fall back: ${medianOf(without)}`,
  ];
}

if (isEntryScript(import.meta.url)) {
  process.exit(main(process.argv.slice(2), join(dirname(fileURLToPath(import.meta.url)), "..")));
}
