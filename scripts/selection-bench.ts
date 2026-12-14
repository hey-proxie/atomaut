/**
 * `node scripts/selection-bench.ts [--refs <file> [--base <ref>]]`: how much of the suite `check:changed` selects, read from the import graph and never by running a test (HEY-54).
 *
 * With no `--refs`, every module of `src/` and `plugins/` is changed alone, and the spread of the selections is printed. With `--refs <file>` (one git ref a line), each ref is selected
 * for as `check:changed` would on that branch: its diff against its merge base with `origin/main`, over its own tree. A fallback counts as the whole suite.
 * It has no selection logic of its own, and it takes no suite slot: it loads no test and starts none.
 *
 * @module
 */
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { changedSince, describeSelection, git, mergeBaseOf, planChecks, readTree } from "./check-changed.ts";
import { isEntryScript } from "./lint-cache.ts";
import { fallbackReasonFor, selectTests } from "./rstest/select-tests.ts";

const MODULE = /^(src|plugins)\/.*\.(ts|tsx|mjs|js)$/;
const TEST = /\.test\.(ts|tsx|mjs)$/;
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
export interface RefSelection { ref: string; selected: number; suite: number; line: string }

/** `--refs <file>` and `--base <ref>`, as given. */
export interface BenchOptions { refs?: string; base?: string }

/** The CLI, over the checkout at `root`. Exit code 2 for an `argv` it does not take, and for a refs file that names no ref. */
export function main(argv: readonly string[], root: string): number {
  const options = parseBenchArguments(argv);
  const refs = options?.refs === undefined ? null : readRefs(options.refs);
  if (options === null || refs?.length === 0) {
    console.error("usage: node scripts/selection-bench.ts [--refs <file of git refs, one a line> [--base <ref>]]");
    return 2;
  }
  console.log((refs === null ? describeSpread(measureModules(root)) : describeRefs(measureRefs(root, refs, options.base))).join("\n"));
  return 0;
}

/** The options in `argv`, `--base` only beside `--refs`. Null for anything else. */
export function parseBenchArguments(argv: readonly string[]): BenchOptions | null {
  const options: BenchOptions = {};
  for (let at = 0; at < argv.length; at += 2) {
    if (!takeOption(options, argv[at], argv[at + 1])) return null;
  }
  return options.base !== undefined && options.refs === undefined ? null : options;
}

/** Put the `flag`'s `value` into `options`; false when the flag is unknown or has no value. */
function takeOption(options: BenchOptions, flag: string, value: string | undefined): boolean {
  if (value === undefined) return false;
  if (flag !== "--refs" && flag !== "--base") return false;
  Object.assign(options, { [flag.slice(2)]: value });
  return true;
}

const readRefs = (path: string): string[] => readFileSync(path, "utf8").split("\n").map((line) => line.trim()).filter(Boolean);

/** The lines for the module `spread`. */
export function describeSpread(spread: Spread): string[] {
  const of = (count: number): string => `${count} (${percent(count, spread.suite)})`;
  return [
    `suite: ${spread.suite} test files; ${spread.changes} modules, each changed alone`,
    `selected: p25 ${of(spread.p25)}, median ${of(spread.median)}, p75 ${of(spread.p75)}, p90 ${of(spread.p90)}`,
    `floor (the smallest selection): ${of(spread.floor)}`,
    `modules selecting over 20% of the suite: ${spread.overFifth}; over 50%: ${spread.overHalf}`,
  ];
}

const percent = (count: number, suite: number): string => `${((count / suite) * PERCENT).toFixed(1)}%`;

/** Change each module of the checkout at `root` alone. One the graph cannot judge (a fixture, a config) falls back whatever the rule, and is left out. */
export function measureModules(root: string): Spread {
  const { present, testFiles, sources, importers } = readTree(root);
  const modules = present.filter((path) => MODULE.test(path) && !TEST.test(path) && fallbackReasonFor(path) === null);
  const counts = modules.map((path) => {
    const selection = selectTests({ changed: [path], testFiles, importers, sources });
    return selection.kind === "selected" ? selection.tests.length : testFiles.length;
  });
  return spreadOf(counts, testFiles.length);
}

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
  return { ref, suite, selected: tests.kind === "fallback" ? suite : tests.tests.length, line: describeSelection(tests, suite) };
}

if (isEntryScript(import.meta.url)) {
  process.exit(main(process.argv.slice(2), join(dirname(fileURLToPath(import.meta.url)), "..")));
}
