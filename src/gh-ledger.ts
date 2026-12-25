// @ts-check

import { existsSync, readFileSync } from "node:fs";
import { parseLedger } from "./gh-ledger/parse-ledger.ts";
import { parseRollup, rollupPathOf, renderPerHour, perHour, perHourCallers } from "./gh-ledger/hourly-callers.ts";
import { renderByQuery, topQueries } from "./gh-ledger/top-queries.ts";
import { renderByRead, readGroups } from "./gh-ledger/read-groups.ts";
import { renderReport } from "./gh-ledger/top-callers.ts";

type CliOptions = { file?: string; account?: string; resource?: string; limit?: number; perHour?: boolean; byRead?: boolean; byQuery?: boolean; since?: number; until?: number; };

/**
 * The command: prints the report that `argv`, the words after the program, asks for.
 * @param argv the command's words
 */
export function main(argv: string[] = process.argv.slice(2)): void {
  printReport(cliOptions(argv));
}

function cliOptions(argv: string[]) {
  const out: CliOptions = {};
  for (let index = 0; index < argv.length; index += 1) {
    index = takeArgument(out, argv, index);
  }
  return out;
}

function takeArgument(out: CliOptions, argv: string[], index: number): number {
  const valued = valueOption(argv[index], argv[index + 1]);
  Object.assign(out, valued ?? switchOrFile(argv[index]));
  return valued ? index + 1 : index;
}

function valueOption(flag: string, value: string): CliOptions | undefined {
  if (flag === "--account") return { account: value };
  if (flag === "--resource") return { resource: value };
  if (flag === "--top") return { limit: Number(value) };
  if (flag === "--since") return { since: Date.parse(value) };
  if (flag === "--until") return { until: Date.parse(value) };
  return undefined;
}

function switchOrFile(argument: string): CliOptions {
  if (argument === "--per-hour") return { perHour: true };
  if (argument === "--by-read") return { byRead: true };
  if (argument === "--by-query") return { byQuery: true };
  return { file: argument };
}

/**
 * The file's text, or "" for a file that is not there: a ledger with no rollup yet is a ledger.
 * @param path the rollup file to read
 * @returns the text of the file
 */
const readIfThere = (path: string): string => (existsSync(path) ? readFileSync(path, "utf8") : "");

type Ledger = { entries: ReturnType<typeof parseLedger>, rollup: ReturnType<typeof parseRollup>, where: Pick<CliOptions, "account" | "resource" | "limit"> };
type Asked = Pick<CliOptions, "perHour" | "byRead" | "byQuery" | "since" | "until">;

if (import.meta.url === `file://${process.argv[1]}`) main();

function printReport({ file, perHour: hourly, byRead, byQuery, since, until, ...where }: CliOptions): void {
  if (file === undefined) refuse("usage: node src/gh-ledger.ts <path to gh-calls.tsv> [--account <login>] [--resource graphql|core] [--top <n>] [--per-hour] [--by-read] [--by-query [--since <iso>] [--until <iso>]]  (--by-query: the graphql calls grouped by the read they made; --per-hour --top <n>: each hour's top <n> callers; --by-read: the reads grouped by caller, subcommand, repository and digest, with their misses by why)");
  const entries = parseLedger(readFileSync(file, "utf8"));
  const rollup = parseRollup(readIfThere(rollupPathOf(file)));
  if ([since, until].some((t) => t !== undefined && Number.isNaN(t))) refuse("gh-ledger: --since and --until take a time such as 2026-10-16T13:00:00Z");
  process.stdout.write(reportOf({ perHour: hourly, byRead, byQuery, since, until }, { entries, rollup, where }));
}

function refuse(message: string): never {
  console.error(message);
  process.exit(2);
}

function reportOf(asked: Asked, ledger: Ledger): string {
  const { entries, where } = ledger;
  if (asked.byQuery) return queryReport(asked, ledger);
  if (asked.byRead) return renderByRead(readGroups(entries, where), where);
  return asked.perHour ? hourlyReport(ledger) : renderReport(entries, where);
}

function queryReport({ since, until }: Asked, { entries, where }: Ledger): string {
  const window = { ...(since === undefined ? {} : { since }), ...(until === undefined ? {} : { until }) };
  return renderByQuery(topQueries(entries, { ...where, ...window }), { account: where.account, ...window });
}

function hourlyReport({ entries, rollup, where }: Ledger): string {
  return renderPerHour(perHour(entries, rollup, where), where.limit === undefined ? undefined : perHourCallers(entries, rollup, where));
}
