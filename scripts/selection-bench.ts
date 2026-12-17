/**
 * `node scripts/selection-bench.ts [--refs <file> | --merges <n>] [--base <ref>]`: how much of the suite `check:changed` selects, read from the import graph and never by running a test (HEY-54).
 *
 * With no `--refs`, every module of `src/` and `plugins/` is changed alone, and the spread of the selections is printed. With `--refs <file>` (one git ref a line), each ref is selected
 * for as `check:changed` would on that branch: its diff against its merge base with `origin/main`, over its own tree. A fallback counts as the whole suite.
 * With `--merges <n>`, the last `n` first-parent merges of the base (`origin/main`, else `main`, or `--base <ref>`) are replayed: each merge's diff against its first parent is selected for over the
 * checkout's own tree, and the median share of the suite is printed over all `n` and over those that did not fall back (HEY-154). It is how to read the median HEY-54's check asks for.
 * It has no selection logic of its own, and it takes no suite slot: it loads no test and starts none.
 *
 * @module
 */
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { changedSince, describeSelection, git, mergeBaseOf, planChecks, planChecksIn, readTree } from "./check-changed.ts";
import { isEntryScript } from "./lint-cache.ts";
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
export interface BenchOptions { refs?: string; merges?: number; base?: string }

/** The CLI, over the checkout at `root`. Exit code 2 for an `argv` it does not take, and for a refs file that names no ref. */
export function main(argv: readonly string[], root: string): number {
  const options = parseBenchArguments(argv);
  const refs = options?.refs === undefined ? null : readRefs(options.refs);
  if (options === null || refs?.length === 0) {
    console.error("usage: node scripts/selection-bench.ts [--refs <file of git refs, one a line> | --merges <n>] [--base <ref>]");
    return 2;
  }
  console.log(describeRun(options, refs, root).join("\n"));
  return 0;
}

/** The lines the CLI prints for `options` over the checkout at `root`, `refs` being the contents of the `--refs` file when one was given. */
function describeRun(options: BenchOptions, refs: readonly string[] | null, root: string): string[] {
  if (options.merges !== undefined) return describeMerges(measureMerges(root, options.merges, options.base));
  return refs === null ? describeSpread(measureModules(root)) : describeRefs(measureRefs(root, refs, options.base));
}

/** The options in `argv`: `--refs` or `--merges` (a whole number of 1 or more), not both, and `--base` only beside one of them. Null for anything else. */
export function parseBenchArguments(argv: readonly string[]): BenchOptions | null {
  const values = parseValues(argv);
  if (values === null) return null;
  const { merges, ...rest } = values;
  const count = merges === undefined ? undefined : Number(merges);
  const countFits = count === undefined || (Number.isInteger(count) && count >= 1);
  const modeFits = (rest.refs === undefined || merges === undefined) && (rest.base === undefined || rest.refs !== undefined || merges !== undefined);
  return countFits && modeFits ? { ...rest, ...(count === undefined ? {} : { merges: count }) } : null;
}

/** The flags of `argv` as the strings they were given, or null for one this tool does not take. */
function parseValues(argv: readonly string[]): { refs?: string; merges?: string; base?: string } | null {
  try {
    return parseArgs({ args: [...argv], options: { refs: { type: "string" }, merges: { type: "string" }, base: { type: "string" } } }).values;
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

/** Change each module of the checkout at `root` alone. One the graph cannot judge (a fixture, a config) falls back whatever the rule, and is left out. */
export function measureModules(root: string): Spread {
  const { present, testFiles, sources, importers } = readTree(root);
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

/** Each of `refs` selected for over its own tree, checked out in a scratch clone so the checkout at `root` is left as it is. `base` stands in for the default branch. */
export function measureRefs(root: string, refs: readonly string[], base?: string): RefSelection[] {
  const clone = mkdtempSync(join(tmpdir(), "selection-bench-"));
  try {
    git(root, ["clone", "--quiet", "--shared", "--no-checkout", ".", clone]);
    return refs.map((ref) => measureRef({ root, clone, base }, ref));
  } finally {
    rmSync(clone, { recursive: true, force: true });
  }
}

/** What `ref` of the checkout at `root` selects, its tree checked out in `clone`; `base` stands in for the default branch. */
function measureRef({ root, clone, base }: { root: string; clone: string; base?: string }, ref: string): RefSelection {
  const head = git(root, ["rev-parse", "--verify", `${ref}^{commit}`]).trim();
  const from = mergeBaseOf(root, base, head);
  git(clone, ["checkout", "--quiet", "--force", "--detach", head]);
  const { tests, suite } = planChecks(clone, from, changedSince(clone, from));
  return refSelection(ref, tests, suite);
}

/** What `tests` selects of the `suite`, named `ref`. */
function refSelection(ref: string, tests: TestSelection, suite: number): RefSelection {
  return { ref, suite, selected: selectedCount(tests, suite), line: describeSelection(tests, suite), fellBack: tests.kind === "fallback" };
}

/** The last `count` first-parent merges of `base` (`origin/main`, else `main`) in the checkout at `root`, newest first, each selected for as `check:changed` would on its own diff over the checkout's tree. */
export function measureMerges(root: string, count: number, base?: string): RefSelection[] {
  const tree = readTree(root);
  return mergesOf(root, count, base).map((merge) => {
    const changed = git(root, ["diff", "--name-only", "--no-renames", `${merge}^1`, merge]).split("\n").filter(Boolean);
    const { tests, suite } = planChecksIn(tree, `${merge}^1`, changed);
    return refSelection(merge.slice(0, SHORT_SHA), tests, suite);
  });
}

/** The first `count` merge commits on the first-parent line of `base` in the checkout at `root`, newest first. */
function mergesOf(root: string, count: number, base?: string): string[] {
  const head = base ?? DEFAULT_BRANCHES.find((branch) => isCommit(root, branch));
  if (head === undefined) throw new Error(`no base: none of ${DEFAULT_BRANCHES.join(", ")} is a commit here. Pass --base <ref>.`);
  return git(root, ["rev-list", "--first-parent", "--merges", `--max-count=${count}`, head]).split("\n").filter(Boolean);
}

const isCommit = (root: string, ref: string): boolean => {
  try {
    git(root, ["rev-parse", "--verify", "--quiet", `${ref}^{commit}`]);
    return true;
  } catch {
    return false;
  }
};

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
