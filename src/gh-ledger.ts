// @ts-check
// THE COMMAND THAT READS THE `gh` CALL LEDGER (#3466): `node src/gh-ledger.ts <path to gh-calls.tsv>`, run by hand on a host. The reading is in `gh-ledger/`, one file per question.

import { existsSync, readFileSync } from "node:fs";
import { parseLedger } from "./gh-ledger/parse-ledger.ts";
import { parseRollup, rollupPathOf, renderPerHour, perHour, perHourCallers } from "./gh-ledger/hourly-callers.ts";
import { renderByQuery, topQueries } from "./gh-ledger/top-queries.ts";
import { renderByRead, readGroups } from "./gh-ledger/read-groups.ts";
import { renderReport } from "./gh-ledger/top-callers.ts";

function cliOptions(argv: string[]) {
  const out: { file?: string; account?: string; resource?: string; limit?: number; perHour?: boolean; byRead?: boolean; byQuery?: boolean; since?: number; until?: number; } = {};
  for (let index = 0; index < argv.length; index += 1) {
    if (argv[index] === "--account") out.account = argv[++index];
    else if (argv[index] === "--resource") out.resource = argv[++index];
    else if (argv[index] === "--top") out.limit = Number(argv[++index]);
    else if (argv[index] === "--per-hour") out.perHour = true;
    else if (argv[index] === "--by-read") out.byRead = true;
    else if (argv[index] === "--by-query") out.byQuery = true;
    else if (argv[index] === "--since") out.since = Date.parse(argv[++index]);
    else if (argv[index] === "--until") out.until = Date.parse(argv[++index]);
    else out.file = argv[index];
  }
  return out;
}

/** @param path @returns {string} "" for a file that is not there: a ledger with no rollup yet is a ledger */
const readIfThere = (path: string): string => (existsSync(path) ? readFileSync(path, "utf8") : "");

if (import.meta.url === `file://${process.argv[1]}`) {
  const { file, perHour: hourly, byRead, byQuery, since, until, ...where } = cliOptions(process.argv.slice(2));
  if (file === undefined) {
    console.error("usage: node src/gh-ledger.ts <path to gh-calls.tsv> [--account <login>] [--resource graphql|core] [--top <n>] [--per-hour] [--by-read] [--by-query [--since <iso>] [--until <iso>]]  (--by-query: the graphql calls grouped by the read they made; --per-hour --top <n>: each hour's top <n> callers; --by-read: the reads grouped by caller, subcommand, repository and digest, with their misses by why)");
    process.exit(2);
  }
  const entries = parseLedger(readFileSync(file, "utf8"));
  const rollup = parseRollup(readIfThere(rollupPathOf(file)));
  if ([since, until].some((t) => t !== undefined && Number.isNaN(t))) {
    console.error("gh-ledger: --since and --until take a time such as 2026-10-16T13:00:00Z");
    process.exit(2);
  }
  if (byQuery) {
    const window = { ...(since === undefined ? {} : { since }), ...(until === undefined ? {} : { until }) };
    process.stdout.write(renderByQuery(topQueries(entries, { ...where, ...window }), { account: where.account, ...window }));
  } else if (byRead) {
    process.stdout.write(renderByRead(readGroups(entries, where), where));
  } else {
    process.stdout.write(hourly
      ? renderPerHour(perHour(entries, rollup, where), where.limit === undefined ? undefined : perHourCallers(entries, rollup, where))
      : renderReport(entries, where));
  }
}
