/**
 * `node scripts/lint-report.ts [--json] [--top <n>]`: the lint debt `eslint-suppressions.json` records -- the totals, by rule, and the files holding the most.
 *
 * ESLINT'S BULK SUPPRESSIONS hold every violation that existed when the file was made; "new code must pass every rule, and that file only shrinks, as each rule's
 * reports are fixed" (eslint.config.ts). This reads that file and answers, from the numbers and not from memory: which rules hold the debt and how much of it, how
 * concentrated it is across files, and which rules are smallest -- the nearest to burn down. It runs no lint and changes nothing.
 *
 * `--json` prints the same aggregation machine-readably. `--top <n>` lists the `n` files holding the most suppressed instances (default 15; `--top 0` lists none).
 *
 * @module
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { isEntryScript } from "./lint-cache.ts";

const SUPPRESSIONS_FILE = "eslint-suppressions.json";
const DEFAULT_TOP = 15;
const PERCENT = 100;
const INSTANCE_COLUMN = 7;
const FILE_COLUMN = 5;

/** `eslint-suppressions.json`'s shape: each file, each rule that file reports, and how many times it reports it. */
export type Suppressions = Record<string, Record<string, { count?: number }>>;

/** One rule's share of the debt: how many suppressed instances, how many files report it, and its share of the total. */
export interface RuleRow { rule: string; instances: number; files: number; share: number }

/** One file's share: the file's path and how many suppressed instances it holds. */
export interface FileRow { file: string; instances: number }

/** The whole debt: the totals, the rules most-first, and the `top` files holding the most. */
export interface Report { totalInstances: number; files: number; rules: number; byRule: RuleRow[]; topFiles: FileRow[] }

/** The CLI as parsed: `--json`, and `--top` a whole number of 0 or more. */
export interface Options { json: boolean; top: number }

/** The CLI over the checkout at `root`. Exit code 2 for an `argv` it does not take. */
export function main(argv: readonly string[], root: string): number {
  const options = parseOptions(argv);
  if (options === null) {
    console.error("usage: node scripts/lint-report.ts [--json] [--top <n>]");
    return 2;
  }
  const report = buildReport(readSuppressions(root), options.top);
  console.log((options.json ? describeAsJson(report) : describeAsText(report)).join("\n"));
  return 0;
}

/** The flags of `argv`: `--json`, and `--top` a whole number of 0 or more. Null for one this tool does not take, or a `--top` that is not such a number. */
export function parseOptions(argv: readonly string[]): Options | null {
  const values = parseFlags(argv);
  if (values === null) return null;
  const top = values.top === undefined ? DEFAULT_TOP : Number(values.top);
  return Number.isInteger(top) && top >= 0 ? { json: values.json === true, top } : null;
}

/** The flags of `argv` as parseArgs reads them, or null for one this tool does not take. */
function parseFlags(argv: readonly string[]): { json?: boolean; top?: string } | null {
  try {
    return parseArgs({ args: [...argv], options: { json: { type: "boolean" }, top: { type: "string" } } }).values;
  } catch {
    return null;
  }
}

/** `eslint-suppressions.json` at `root`, read and parsed. */
function readSuppressions(root: string): Suppressions {
  return JSON.parse(readFileSync(join(root, SUPPRESSIONS_FILE), "utf8"));
}

/** The debt `data` holds: the totals, the rules most-first, and the `top` files holding the most. */
export function buildReport(data: Suppressions, top: number): Report {
  const files = fileTotals(data);
  const rules = ruleTotals(data);
  const totalInstances = files.reduce((sum, row) => sum + row.instances, 0);
  const byRule = [...rules.entries()]
    .map(([rule, totals]) => ({ rule, instances: totals.instances, files: totals.files, share: shareOf(totals.instances, totalInstances) }))
    .sort(mostFirst);
  return { totalInstances, files: files.length, rules: rules.size, byRule, topFiles: topFilesOf(files, top) };
}

/** Each file in `data` and how many suppressed instances it holds. */
function fileTotals(data: Suppressions): FileRow[] {
  return Object.entries(data).map(([file, ruleCounts]) => ({ file, instances: instancesOf(ruleCounts) }));
}

/** How many suppressed instances one file's `ruleCounts` hold. */
function instancesOf(ruleCounts: Record<string, { count?: number }>): number {
  return Object.values(ruleCounts).reduce((sum, info) => sum + (info?.count ?? 0), 0);
}

/** Each rule in `data`: how many suppressed instances, and how many files report it. */
function ruleTotals(data: Suppressions): Map<string, { instances: number; files: number }> {
  const rules = new Map<string, { instances: number; files: number }>();
  for (const ruleCounts of Object.values(data)) addRulesTo(rules, ruleCounts);
  return rules;
}

/** Adds one file's `ruleCounts` into `rules`. */
function addRulesTo(rules: Map<string, { instances: number; files: number }>, ruleCounts: Record<string, { count?: number }>): void {
  for (const [rule, info] of Object.entries(ruleCounts)) addRuleTo(rules, rule, info?.count ?? 0);
}

/** Adds `count` suppressed instances of `rule` to `rules`, opening its entry when this is the first file to report it. */
function addRuleTo(rules: Map<string, { instances: number; files: number }>, rule: string, count: number): void {
  const totals = rules.get(rule) ?? { instances: 0, files: 0 };
  totals.instances += count;
  totals.files += 1;
  rules.set(rule, totals);
}

/** `instances` as a share of `total`, and 0 when there is no total to share into. */
function shareOf(instances: number, total: number): number {
  return total === 0 ? 0 : instances / total;
}

/** The `top` files of `files` holding the most suppressed instances, most-first. */
function topFilesOf(files: FileRow[], top: number): FileRow[] {
  return [...files].sort(mostFirst).slice(0, top);
}

/** `a` before `b` when `a` holds more suppressed instances than `b`. */
function mostFirst(a: { instances: number }, b: { instances: number }): number {
  return b.instances - a.instances;
}

/** `report` as JSON: the whole aggregation, machine-readably. */
function describeAsJson(report: Report): string[] {
  return [JSON.stringify(report, null, 2)];
}

/** `report` as the readable table: the totals, the rules most-first, and the top files. */
function describeAsText(report: Report): string[] {
  return [
    summaryLine(report), "",
    "By rule, most instances first (instances, files reporting it, share of the total):",
    ...ruleLines(report),
    ...fileSection(report),
  ];
}

/** The opening line: the totals `report` summarizes. */
function summaryLine(report: Report): string {
  return `eslint-suppressions.json holds ${report.totalInstances} suppressed instances across ${report.files} files and ${report.rules} rules.`;
}

/** One aligned line per rule of `report`, most-first. */
function ruleLines(report: Report): string[] {
  const width = Math.max(...report.byRule.map((row) => row.rule.length));
  return report.byRule.map((row) => `  ${row.rule.padEnd(width)}  ${String(row.instances).padStart(INSTANCE_COLUMN)}  ${String(row.files).padStart(FILE_COLUMN)} files  ${percent(row.share)}`);
}

/** `share` as a percentage, to one decimal. */
function percent(share: number): string {
  return `${(share * PERCENT).toFixed(1)}%`;
}

/** The blank line, the header and one aligned line per top file of `report`, or nothing when it has no files to list. */
function fileSection(report: Report): string[] {
  if (report.topFiles.length === 0) return [];
  const width = Math.max(...report.topFiles.map((row) => row.file.length));
  const lines = report.topFiles.map((row) => `  ${row.file.padEnd(width)}  ${String(row.instances).padStart(INSTANCE_COLUMN)}`);
  return ["", `The ${report.topFiles.length} files holding the most suppressed instances:`, ...lines];
}

if (isEntryScript(import.meta.url)) {
  process.exit(main(process.argv.slice(2), join(dirname(fileURLToPath(import.meta.url)), "..")));
}
