// @ts-check
// THE READER OF THE `gh` CALL LEDGER (#3466) -- a module with almost nothing to import, since it is run by hand on a host
// where nothing else is wanted: node's own, `api-pool.ts` (a leaf) and the two delegates of `ticket-port/` (`core-pool-probe.ts`, `graphql-pool-probe.ts`) and `plugins/rows.ts`, which ask the code host for a pool's probe
// and for the runner of a queued call only when a refusal is diagnosed or a queue is retried.
//
// `plugins/github/wrapper/gh` WRITES the ledger (one TAB-separated line per call, shell, so a call pays no node start-up and the wrapper has
// no dependency on where this checkout lives); this file only READS it and answers the question #3448 could not: WHICH
// caller spends a pool. `gh api rate_limit` shows how much is left and is a broken gauge (#1967); it never says who spent it.
//
// (#4898) IT ALSO OWNS THE QUEUE BESIDE THE LEDGER: a WRITE that GitHub refused for a rate limit is held by `plugins/github/wrapper/gh` in
// `<config dir>/refused-queue` and made by the gate after the reset (`ghQueueTick`, below), and a pool that passes 70% of its
// hour leaves a ledger incident naming the callers that spent it (`poolAlarms`). The wrapper writes the files and this file
// reads, retries and clears them, the same split the ledger has.

import { readFileSync } from "node:fs";
import {
  DEFAULT_TOP, callerScript, cliOptions, parseLedger, parseRollup, renderByQuery, renderReport,
  rollupPathOf, topQueries,
} from "./gh-ledger-m1.ts";
import type { LedgerEntry } from "./gh-ledger-m1.ts";
import { NO_VERDICT, perHour, perHourCallers, readIfThere, renderPerHour, verdictOf } from "./gh-ledger-m2.ts";
export { ALARM_FRACTION, NO_VERDICT, QUEUE_DIR, alarmLine, dueCalls, ghQueueTick, perHour, perHourCallers, poolAlarms, poolLeftOfQueued, readQueue, recordPoolAlarms, refusalKind, renderPerHour, retryDue, sessionAlarms, spawnQueued, verdictOf } from "./gh-ledger-m2.ts";
export type { QueuedCall, RunQueued } from "./gh-ledger-m2.ts";
export { NO_CALLER, POOL_POINTS, QUEUED_EXIT, SESSION_SHELL, UNNAMED_QUERY, attachFollowUps, callerScript, isAppLogin, ledgerAccountOf, parseLedger, parseLine, parseRollup, renderByQuery, renderReport, rollupPathOf, settle, spenderPhrase, spenderPhraseFor, topCallers, topQueries, topSpender } from "./gh-ledger-m1.ts";
export type { LedgerEntry } from "./gh-ledger-m1.ts";

// --- #4898: A RATE LIMIT NEVER STOPS A SESSION -- THE REFUSED-CALL QUEUE
//
// 2026-10-10: `pr:open` was refused with `GraphQL: API rate limit already exceeded` after every check had passed, and the worker
// stopped and asked a human to rerun it. A refused WRITE has changed nothing on GitHub, so it is safe to make again later; this is
// the reader, retrier and clearer of the files `plugins/github/wrapper/gh` leaves for it. Per entry, in `<config dir>/refused-queue/`:
//   `<id>.argv`      the call's arguments, NUL-separated (a body holds newlines, so no line format can carry it)
//   `<id>.stdin`     what the call read on stdin, when it read any
//   `<id>.fileN`     a copy of each `--body-file`/`--input` the arguments named: the caller's scratch file is gone by the retry
//   `<id>.then.N`    a follow-up call, NUL-separated, made only when this one succeeded (`pr:open`'s arm and label)
//   `<id>.meta`      `key<TAB>value` lines, written LAST and renamed into place, so an entry without one is a torn write and is skipped
// A READ is never queued: its answer is wanted now, and a refused read passes through as it always did.

// --- #4898: THE 70% BUDGET ALARM -- which pool is nearly spent, and by whom, BEFORE it refuses

// --- #1517: THE SESSION ALARM -- which session spends a burst, named BEFORE the pool is near its line

// --- #4898: THE GATE'S TICK -- retry what is due, then read the budget

// --- #4148 residual (agent-org#742): WHICH READS MISS, AND WHY
//
// `plugins/github/wrapper/gh` ends a read's ledger line with the read cache's verdict: `<hit|miss>-<why>:<argv digest>:<key digest>:<repository slug>`
// (`-` for a call the cache did not look at). The argument digest says "the same question", so a group of reads with one caller,
// subcommand, repository and digest is one question asked again. A HIT's line says `cache` (it spent no pool), so it is counted with
// the group its call made: it is in scope under `--resource` only when a call of that group spent the pool named.

const NO_DIGEST = "-";

type ReadLine = { key: string; caller: string; command: string; repository: string; digest: string; resource: string; time: string; outcome: "hit" | "miss" | "unknown"; why: string };

type ReadGroup = { caller: string; command: string; repository: string; digest: string; calls: number; hits: number; unknown: number; misses: Record<string, number>; };
type ReadReport = { from: string; to: string; groups: ReadGroup[]; calls: number; hits: number; misses: number; unknown: number; uncached: number; };

const missesOf = (g: ReadGroup) => Object.values(g.misses).reduce((n, c) => n + c, 0);

/**
 * THE READS, GROUPED: by caller script, subcommand, repository and arguments' digest (the key's digest is left out on purpose, so "the same
 * question with M different keys" is one group). Per group: its calls, its hits and its misses by `why`. The busiest first, at most `limit`;
 * the totals are over all of them. Hits join to their group's calls (see the section note), and `resource` and `account` narrow the reads.
 * @param entries @param {{account?: string, resource?: string, limit?: number}} [where]
 * @returns
 */
export function readGroups(entries: LedgerEntry[], { account, resource, limit = DEFAULT_TOP }: { account?: string; resource?: string; limit?: number; } = {}): ReadReport {
  const own = entries.filter((e) => account === undefined || e.account === account);
  const onPool = (name: string) => resource === undefined || name === resource;
  const uncached = own.filter((e) => e.cache === "-" && onPool(e.resource.replace(/\?$/, ""))).length;
  const lines = own.map(readLineOf).filter((r): r is ReadLine => r !== null);
  const spent = new Set(lines.filter((r) => r.outcome !== "hit" && onPool(r.resource)).map((r) => r.key));
  const scoped = lines.filter((r) => (r.outcome === "hit" ? resource === undefined || spent.has(r.key) : onPool(r.resource)));

  const byKey: Map<string, ReadGroup> = new Map();
  for (const readLine of scoped) {
    const group = byKey.get(readLine.key) ?? { caller: readLine.caller, command: readLine.command, repository: readLine.repository, digest: readLine.digest, calls: 0, hits: 0, unknown: 0, misses: {} };
    group.calls += 1;
    if (readLine.outcome === "hit") group.hits += 1;
    else if (readLine.outcome === "unknown") group.unknown += 1;
    else group.misses[readLine.why] = (group.misses[readLine.why] ?? 0) + 1;
    byKey.set(readLine.key, group);
  }
  const all = [...byKey.values()].sort((a, b) => b.calls - a.calls || a.caller.localeCompare(b.caller) || a.command.localeCompare(b.command)
    || a.repository.localeCompare(b.repository) || a.digest.localeCompare(b.digest));
  const sum = (f: (g: ReadGroup) => number) => all.reduce((n, g) => n + f(g), 0);
  const times = scoped.map((r) => r.time).sort();
  return { from: times[0] ?? "", to: times[times.length - 1] ?? "", groups: all.slice(0, limit), calls: sum((g) => g.calls), hits: sum((g) => g.hits),
    misses: sum(missesOf), unknown: sum((g) => g.unknown), uncached };
}

/** @returns null for a line that is not a read: an incident, or a call the cache did not look at (`-`), which is counted apart */
function readLineOf(entry: LedgerEntry): ReadLine | null {
  if (entry.resource === "incident" || entry.cache === "-") return null;
  const caller = callerScript(entry.caller);
  const resource = entry.resource.replace(/\?$/, "");
  const verdict = entry.cache === undefined ? null : verdictOf(entry.cache);
  const repository = verdict?.repository ?? NO_VERDICT;
  const digest = verdict?.argv ?? NO_DIGEST;
  return { key: [caller, entry.command, repository, digest].join("\t"), caller, command: entry.command, repository, digest, resource, time: entry.time,
    outcome: verdict?.outcome ?? "unknown", why: verdict?.why ?? NO_VERDICT };
}

/**
 * The report `--by-read` prints: a header naming the window, the totals and the calls the cache did not read, then one line per group with
 * its misses by why. A reading with no reads says so; it never prints an empty table.
 * @param report @param {{account?: string, resource?: string}} [where]
 */
export function renderByRead(report: ReadReport, where: { account?: string; resource?: string; } = {}): string {
  const scope = `${where.account ? `, account ${where.account}` : ""}${where.resource ? `, resource ${where.resource}` : ""}`;
  const uncached = `${report.uncached} calls the cache did not look at`;
  if (report.calls === 0) return `gh ledger: no reads recorded${scope}; ${uncached}\n`;
  const head = `gh ledger reads: ${report.calls} reads, ${report.from} .. ${report.to}${scope}: ${report.hits} hits, ${report.misses} misses, ` +
    `${report.unknown} with no verdict; ${uncached}\n`;
  const rows = report.groups.map((group) => {
    const why = Object.entries(group.misses).sort(([a, x], [b, y]) => y - x || a.localeCompare(b)).map(([w, n]) => `${w} ${n}`);
    if (group.unknown > 0) why.push(`${NO_VERDICT} ${group.unknown}`);
    return `${String(group.calls).padStart(6)} calls  ${String(group.hits).padStart(6)} hits  ${group.caller}  [${group.command}]  ${group.repository}  ${group.digest}  ` +
      (why.length === 0 ? "no miss" : `misses: ${why.join(", ")}`);
  });
  return `${head}${rows.join("\n")}\n`;
}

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
