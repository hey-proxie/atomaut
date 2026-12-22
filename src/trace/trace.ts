#!/usr/bin/env node
// command: trace -- every model turn, wake and GitHub event of one row, in order (a11ign/a11ign#3494, first and second slices).
//
// `atomaut trace -- <row-or-pr> [--since <ISO>] [--store <path>] [--json 1]`, and `atomaut trace -- <row-or-pr> --html --out <path>` (the swimlane, `swimlane.ts`, #3512), and `atomaut trace -- --aggregate [--since <ISO>] [--calls <n>] [--store <path>] [--json 1]` (`aggregate.ts`, #3513), and `atomaut trace -- --map --out <path> [--repo <r>] [--week <n>] [--cause <c>] [--since <ISO>] [--calls <n>] [--store <path>]` (`map.ts`, #3514)
//
// THE WATERFALL (`waterfall.ts`, #3511) is printed first, above the events: the row's eight phases, WORKING versus WAITING with what it waited on, tokens and dollars per phase, every repeat flagged.
//
// It does three things in order: INGEST the Claude transcripts, the Codex reviewers' sessions and the wake ledger, INGEST what GitHub saw of the row and its pull requests (`github-events.ts`),
// then PRINT the events about the row. Each ingest appends only the events the store does not have, so running it twice, or for two rows, adds nothing the first did
// not. What the store does NOT hold is named in the footer of every report so the absence is not read as "nothing happened": the deferral spans from before the gate's log began,
// and from when each kind of actor's transcripts and each account's `gh` calls are held. The `gh` call ledgers are ingested beside the transcripts (`gh-calls.ts`, #3516), and so is the gate's log of ended deferrals (`wake-deferral-log`, #3510).
//
// GITHUB IS READ THROUGH `gh api` ONLY, ON THE REST `core` POOL AND NEVER THE SEARCH API (30 calls a minute per user: a 1,500-call pass spent a person's limit on 2026-10-05, #3644), to learn which rows
// a pull request closes and which pull requests close a row (the row's timeline, the pull requests list), and then for the events themselves. The aggregate SAYS what it may spend before its first call,
// PACES itself and stops at a floor of `X-Ratelimit-Remaining`; the calls are counted and the report says how many were made.
import { readFileSync, realpathSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { DEFERRAL_LOG_FILE } from "../deferral-log.ts";
import { stateEntryPath } from "../host-config.ts";
import { defaultStore } from "./otel-receiver.ts";
import { parseLedger } from "../wakes-per-row.ts";
import { weekStart } from "./aggregate-m2.ts";
import { buildMap } from "./map.ts";
import { renderWakeCache, wakeCache } from "./wake-cache.ts";
import { isManagerSpend, mainManagerSpend } from "./manager-spend.ts";
import { ghCallLines } from "./gh-calls.ts";
import { countingGh, readGithubEvents } from "./github-events.ts";
import { recordPeak, type TraceJob, traceMemoryFile } from "./memory-share.ts";
import {
  appendToStore, compactStore, COST_BY, costBy, DEFINITIONS, eventsForRow, readStore,
  repriceEvents, outcomeSplit,
} from "./store.ts";
import { renderWaterfall } from "./waterfall.ts";
import { DEFINITIONS as WATERFALL_DEFINITIONS } from "./waterfall-reading.ts";
import type { CostBy, OutcomeRow, TraceEvent } from "./store.ts";
import {
  COST_DECIMALS, MS_PER_HOUR, SETTLE_AFTER_MS, costReport, ingestTranscripts, line, subjectsOf,
} from "./trace-m1.ts";
import type { IngestReport } from "./trace-m1.ts";
import {
  MS_PER_DAY, NOT_HELD, actorOf, commandWord, deferralHeldLine, flagsOf, ghLedgerFiles, heldFrom,
  ingestLines, reportStop, waterfallsOf, writeSwimlanes,
} from "./trace-m2.ts";
import { BYTES_PER_KB, COMPACT_STORE_WORD, COST_WORD, DEFAULT_AGGREGATE_WEEKS, DEFAULT_GITHUB_CALLS, DUPLICATES_WORD, FRESHNESS_FLAG, HTML_FLAG, INGEST_FLAG, ISO_WEEK_ONE_DAY, MAP_FLAG, MAX_ISO_WEEK, WAKE_CACHE_FLAG, WAKE_OUTCOMES_FLAG, WEEK_DAYS, ghApi, githubSummary, ingestHome, isAggregate, isMap, mainAggregate, mainDuplicates, mainFreshness, mainIngest, parseArgs, parseCompactStoreArgs, parseWakeCacheArgs, promptLogFiles, readSources, resolveSubject } from "./trace-m3.ts";
export { budgetLine, githubEventsOfMerged, githubEventsOfNamed, githubSummary, isAggregate, isMap, meteredGhApi, parseAggregateArgs, parseArgs, parseMergePaths, parseWakeCacheArgs, readMergePaths, resolveSubject } from "./trace-m3.ts";
export { NOT_HELD, PROMPT_LOG_FILES, budgetedGh, httpStatusOf, listMergedPulls, listOpenRows, readListings, readMoves, splitHttp, waterfallsOf, writeSwimlanes } from "./trace-m2.ts";
export { REKEY_EVERY_MS, SETTLE_AFTER_MS, ingestDeferrals, ingestTranscripts, servedWakeEvents, settleWakeOutcomes, tickHealthFooter } from "./trace-m1.ts";

export const isWakeCache = (argv: string[]) => argv.includes(WAKE_CACHE_FLAG);

const isWakeOutcomes = (argv: string[]) => argv.includes(WAKE_OUTCOMES_FLAG);

const isIngest = (argv: string[]) => argv.includes(INGEST_FLAG);

const isFreshness = (argv: string[]) => argv.includes(FRESHNESS_FLAG);

const isCompactStore = (argv: string[]) => argv.includes(COMPACT_STORE_WORD);

const isDuplicates = (argv: string[]) => commandWord(argv) === DUPLICATES_WORD;

const isCost = (argv: string[]) => commandWord(argv) === COST_WORD;

const COST_USAGE = `trace cost --by ${COST_BY.join("|")} [--since <ISO>] [--store <path>]`;

const percent = (part: number, whole: number) => (whole === 0 ? "-" : `${((100 * part) / whole).toFixed(1)}%`);

/** A stop of the run (the budget, the floor, a GitHub error that outlasted its tries) is a report: its message, exit 1, no stack. */
async function mainOrReportStop() {
  try {
    await main();
    keepPeak(process.argv.slice(2));
  } catch (error) {
    reportStop(error);
  }
}

/** Keep what this process, run with `argv`, took at most, which `maxRSS` counts in kilobytes, for the next lease of its job. */
function keepPeak(argv: string[]): void {
  const job = measuredJob(argv);
  if (job !== null) recordPeak(job, process.resourceUsage().maxRSS * BYTES_PER_KB, { file: traceMemoryFile(), now: Date.now() });
}

/** The job whose peak memory a run of `argv` measures (HEY-249), or null for one that no lease is sized by. */
function measuredJob(argv: string[]): TraceJob | null {
  if (isIngest(argv)) return "ingest";
  if (isMap(argv)) return "map";
  return argv.includes(HTML_FLAG) ? "row" : null;
}

async function main() {
  if (isDuplicates(process.argv.slice(2))) return mainDuplicates();
  if (isCost(process.argv.slice(2))) return mainCost();
  if (isManagerSpend(process.argv.slice(2))) return mainManagerSpend(process.argv.slice(2));
  if (isCompactStore(process.argv.slice(2))) return void compactStore(parseCompactStoreArgs(process.argv.slice(2))).forEach((line) => console.log(line));
  if (isIngest(process.argv.slice(2))) return mainIngest();
  if (isFreshness(process.argv.slice(2))) return mainFreshness();
  if (isAggregate(process.argv.slice(2))) return mainAggregate();
  if (isWakeCache(process.argv.slice(2))) return mainWakeCache();
  if (isWakeOutcomes(process.argv.slice(2))) return mainWakeOutcomes();
  if (isMap(process.argv.slice(2))) return mainMap();
  const { number, since, store: storePath, json, html, out } = parseArgs(process.argv.slice(2));
  const { homeProjectDeclaration } = await import("../project-config.ts");
  const rowRepo = homeProjectDeclaration().tracker[0].repo;
  const cache = stateEntryPath("");
  const { store, report: ingested } = ingestTranscripts({ root: join(homedir(), ".claude", "projects"), codexRoot: join(homedir(), ".codex", "sessions"), since, ledger: parseLedger(readFileSync(join(cache, "wake-ledger"), "utf8")), rowRepo, storePath, ghLedgers: ghLedgerFiles(), deferralLogs: [join(cache, DEFERRAL_LOG_FILE)], promptLogs: promptLogFiles(cache) });
  const gh = countingGh(ghApi);
  const { rows, prs } = resolveSubject(number, rowRepo, gh);
  const seen = readGithubEvents({ rows, prs, repo: rowRepo, gh });
  const github = { calls: gh.calls, read: seen.length, added: appendToStore(store, seen).added };
  const events = eventsForRow(store.events, { rows, prs });
  const now = Date.now();
  if (html) return writeSwimlanes({ out: out as string, subjects: subjectsOf({ rows, prs, number, events }), now, github });
  console.log(json ? JSON.stringify({ number, rows, prs, github, waterfalls: waterfallsOf({ rows, prs, number, events, now }), events: repriceEvents(events) }, null, 2) : render({ number, rows, prs, events, ingest: ingested, github, held: store.events, now }));
}

function mainCost() {
  const { by, since, store } = parseCostArgs(process.argv.slice(2));
  const events = repriceEvents(readStore(store));
  for (const line of costReport(costBy(events, by, since), { by, since, store, events: events.length })) console.log(line);
}

/** `trace cost --by day|row|cause|session [--since <ISO>] [--store <path>]`: `--by` is required, because a sum with no stated grouping is the hand-rolled one. */
function parseCostArgs(argv: string[]) {
  const [, ...given] = argv.filter((word) => word !== "--");
  const flags: Record<string, string> = {};
  for (let index = 0; index < given.length; index += 2) Object.assign(flags, costFlagAt(given, index));
  if (!COST_BY.includes(flags.by as CostBy)) throw new Error(`--by must be one of ${COST_BY.join(", ")} (got ${flags.by ?? "nothing"}): ${COST_USAGE}`);
  const since = flags.since === undefined ? null : Date.parse(flags.since);
  if (since !== null && Number.isNaN(since)) throw new Error(`--since must be an ISO time (got ${flags.since})`);
  return { by: flags.by as CostBy, since, store: flags.store ?? defaultStore() };
}

function costFlagAt(given: string[], index: number) {
  const name = given[index];
  if (!["--by", "--since", "--store"].includes(name) || given[index + 1] === undefined) throw new Error(`unknown argument ${given.slice(index).join(" ")}: ${COST_USAGE}`);
  return { [name.slice(2)]: given[index + 1] };
}

/**
 * The report for one row's events, as text.
 * `held` is every event of the store, for the footer's "held from"; `now` is the reading's time, which an open phase runs to
 */
export function render({ number, rows, prs, events: found, ingest: ingested, github, held, now = Date.now() }: {
        number: number; rows: number[]; prs: number[]; events: TraceEvent[]; ingest?: IngestReport;
        github?: { calls: number; read: number; added: number; }; held?: TraceEvent[]; now?: number;
    }) {
  const events = repriceEvents(found).filter((event) => event.source !== "gh-ledger"); // a row can hold thousands of calls: they are summarised below, never one line each
  const turns = events.filter((event) => event.kind === "turn");
  const priced = turns.filter((event) => typeof event.costUsd === "number");
  const total = priced.reduce((sum, event) => sum + (event.costUsd ?? 0), 0);
  const sessions = [...new Set(events.filter((event) => event.source !== "github" && event.source !== "deferral-log").map((event) => event.session))];
  const fromGithub = events.filter((event) => event.source === "github").length;
  const named = [rows.length > 0 ? `rows: ${rows.map((row) => `#${row}`).join(", ")}` : "", prs.length > 0 ? `pull requests: ${prs.map((pr) => `#${pr}`).join(", ")}` : ""].filter(Boolean);
  const out = [`TRACE #${number}${named.length > 0 ? `  (${named.join("; ")})` : ""}`];
  for (const { title, waterfall: drawn } of waterfallsOf({ rows, prs, number, events: found, now })) out.push("", ...renderWaterfall(drawn, { title, now }));
  out.push("", "EVENTS");
  if (events.length === 0) out.push("no events: nothing in the store names this row or its pull requests within the ingested window (widen it with --since).");
  for (const event of events) out.push(line(event));
  out.push("", `${events.length} events (${fromGithub} from GitHub), ${turns.length} turns across ${sessions.length} sessions (${sessions.join(", ")})`);
  out.push(`cost $${total.toFixed(COST_DECIMALS)} over ${priced.length} priced turns; ${turns.length - priced.length} turns have a model with no price and are NOT in that total`);
  if (turns.length > 0) out.push("per actor on this row:", ...actorTotals(turns));
  if (ingested) out.push(...ingestLines(ingested));
  if (held) out.push("TRANSCRIPTS HELD, per actor (the earliest turn or wake in the store; Claude Code sessions and Codex reviewer sessions):", ...heldFrom(held));
  out.push(...ghCallLines({ events: found, held }));
  if (held) out.push(deferralHeldLine(held));
  if (github) out.push(`GitHub: ${github.calls} REST calls (gh api); ${github.read} events read, ${github.added} new to the store`);
  out.push(NOT_HELD, "", ...WATERFALL_DEFINITIONS, ...DEFINITIONS);
  return out.join("\n");
}

/** One line per actor of the row: its turns, its priced cost, and its output tokens. */
function actorTotals(turns: TraceEvent[]) {
  const byActor: Map<string, ActorTotal> = new Map();
  for (const turn of turns) byActor.set(actorOf(turn), addTurn(byActor.get(actorOf(turn)) ?? { turns: 0, priced: 0, cost: 0, output: 0 }, turn));
  return [...byActor].map(([actor, t]) => `  ${actor.padEnd(26)} ${String(t.turns).padStart(4)} turns  $${t.cost.toFixed(COST_DECIMALS)} over ${t.priced} priced  out ${t.output}`);
}

type ActorTotal = { turns: number; priced: number; cost: number; output: number; };

function addTurn(total: ActorTotal, { tokens, costUsd }: TraceEvent): ActorTotal {
  const counted = { ...total, turns: total.turns + 1, output: total.output + (tokens?.output ?? 0) };
  if (typeof costUsd !== "number") return counted;
  return { ...counted, priced: total.priced + 1, cost: total.cost + costUsd };
}

async function mainMap() {
  const { since, store: storePath, out, budget, filter } = parseMapArgs(process.argv.slice(2));
  const { rowRepo, now, store, pulls, unreadRows, github } = await readSources({ since, storePath, budget, log: console.log });
  writeFileSync(out, buildMap({ events: repriceEvents(store.events), pulls, rowRepo, window: { from: since, to: now }, filter, generatedAt: now }));
  console.log(`wrote ${out}: the merged rows since ${new Date(since).toISOString()}; ${githubSummary({ github, budget, unread: unreadRows.length })}`);
}

/**
 * `trace -- --map --out <path> [--repo <r>] [--week <n>] [--cause <c>] [--since <ISO>] [--calls <n>] [--store <path>]`: the across-rows process map, written to one HTML file. `--since` is the start of
 * the merge window and is NOT rounded to a Monday (a map of the last 7 days is a map of the last 7 days); without it the window starts where `--aggregate`'s does, or at `--week`'s Monday when that is given.
 */
export function parseMapArgs(argv: string[], now: number = Date.now()) {
  const rest = (argv[0] === "--" ? argv.slice(1) : argv).filter((word) => word !== MAP_FLAG);
  const flags = flagsOf(rest);
  if (!flags.out) throw new Error("usage: trace -- --map --out <path> [--repo <r>] [--week <n>] [--cause <c>] [--since <ISO>] [--calls <n>] [--store <path>]");
  const week = flags.week === undefined ? undefined : parseWeek(flags.week, now);
  const requested = flags.since ? Date.parse(flags.since) : (week ?? weekStart(now) - DEFAULT_AGGREGATE_WEEKS * WEEK_DAYS * MS_PER_DAY);
  if (Number.isNaN(requested)) throw new Error(`--since must be an ISO time (got ${flags.since})`);
  const budget = flags.calls === undefined ? DEFAULT_GITHUB_CALLS : Number(flags.calls);
  if (!Number.isInteger(budget) || budget < 0) throw new Error(`--calls must be a whole number of gh api calls (got ${flags.calls})`);
  return { since: requested, store: flags.store ?? defaultStore(), out: flags.out, budget, filter: { repo: flags.repo, week, cause: flags.cause } };
}

/**
 * `--week` names one Monday-first UTC week: `2026-W40`, any day or time in it (`2026-09-30`), or a bare ISO week number `40` of this year. Returns its Monday 00:00 UTC.
 */
export function parseWeek(text: string, now: number) {
  const iso = /^(?:(\d{4})-W)?(\d{1,2})$/i.exec(text);
  if (iso) return mondayOfNumberedWeek(iso, text, now);
  const day = Date.parse(text);
  if (Number.isNaN(day)) throw new Error(`--week must be an ISO week (2026-W40 or 40) or a date in the week (got ${text})`);
  return weekStart(day);
}

function mondayOfNumberedWeek(iso: RegExpExecArray, text: string, now: number) {
  const week = Number(iso[2]);
  if (week < 1 || week > MAX_ISO_WEEK) throw new Error(`--week ${text} is not an ISO week (1 to ${MAX_ISO_WEEK})`);
  const year = iso[1] ? Number(iso[1]) : new Date(now).getUTCFullYear();
  return weekStart(Date.UTC(year, 0, ISO_WEEK_ONE_DAY)) + (week - 1) * WEEK_DAYS * MS_PER_DAY;
}

async function mainWakeCache() {
  const { since, until, store: storePath, json } = parseWakeCacheArgs(process.argv.slice(2));
  const { homeProjectDeclaration } = await import("../project-config.ts");
  const rowRepo = homeProjectDeclaration().tracker[0].repo;
  const now = Date.now();
  const ledger = parseLedger(readFileSync(stateEntryPath("wake-ledger"), "utf8"));
  const { store, report: ingested } = ingestTranscripts({ root: join(homedir(), ".claude", "projects"), codexRoot: join(homedir(), ".codex", "sessions"), since, ledger, rowRepo, storePath, now });
  const report = wakeCache({ events: repriceEvents(store.events), window: { from: since, to: until } });
  console.log(json ? JSON.stringify(report, null, 2) : renderWakeCache(report, { footer: ["", ...ingestLines(ingested)] }));
}

/** `--wake-outcomes`: ingest (which settles the outcomes of the wakes whose windows have closed), then print the split of the window's wakes. */
async function mainWakeOutcomes() {
  const { since, until, store: storePath, json } = parseWakeOutcomesArgs(process.argv.slice(2));
  const { homeProjectDeclaration } = await import("../project-config.ts");
  const { store, report: ingested } = ingestHome({ since, storePath, rowRepo: homeProjectDeclaration().tracker[0].repo });
  const split = outcomeSplit({ events: store.events, window: { from: since, to: until } });
  const reader = `reader: outcome and runId of each wake event, set by \`settleWakeOutcomes\` (src/trace/trace.ts) from the \`gh\` ledgers' lines in the store, the turns' command text and tool calls, and the two prompt:session logs; `
    + `${ingested.outcomes?.countedHours ?? 0} UTC hours are counted by the ledger with no shortfall in the store; ${ingested.outcomes?.settled ?? 0} wake outcomes written by this run, ${ingested.outcomes?.pending ?? 0} waiting for a batch (written together once the oldest is ${SETTLE_AFTER_MS / MS_PER_HOUR} hours old)`;
  console.log(json ? JSON.stringify(split, null, 2) : renderOutcomeSplit(split, { footer: ["", reader, ...ingestLines(ingested)] }));
}

/** The split as a reader prints it: one row per cause, then each outcome as its own line, `null` included, so an outcome nobody could tell is never folded into `no-op`. */
export function renderOutcomeSplit(report: ReturnType<typeof outcomeSplit>, extra: { footer?: string[]; } = {}) {
  const { total, byCause, window } = report;
  const cell = (value: number | string, width: number) => String(value).padStart(width);
  const line = (row: OutcomeRow) => `${row.cause.padEnd(46)}${cell(row.wakes, 7)}${cell(row.wrote, 7)}${cell(row.noOp, 7)}${cell(row.escalated, 10)}${cell(row.null, 7)}`;
  return [
    "TRACE --WAKE-OUTCOMES (a reading at a moment: re-run it, do not quote it)", "",
    "DEFINITION", `- ${DEFINITIONS.find((definition) => definition.startsWith("WAKE OUTCOME"))}`, "",
    `window ${new Date(window.from).toISOString()} to ${new Date(window.to).toISOString()}: ${total.wakes} wakes`, "",
    `${"cause".padEnd(46)}${cell("wakes", 7)}${cell("wrote", 7)}${cell("no-op", 7)}${cell("escalated", 10)}${cell("null", 7)}`,
    ...byCause.map(line), line(total), "",
    ...(["wrote", "no-op", "escalated", "null"] as const).map((outcome) => {
      const count = total[outcome === "no-op" ? "noOp" : outcome];
      return `${outcome.padEnd(10)}${cell(count, 7)}  ${percent(count, total.wakes)}`;
    }),
    `${"  of which not yet settled".padEnd(10)}${cell(total.unsettled, 5)}  (a window still open, or a batch not yet written)`,
    "", "null counts a wake whose outcome the store could not tell and one not yet settled: it is never a `no-op`.",
    ...(extra.footer ?? []),
  ].join("\n");
}

/**
 * `trace -- --wake-outcomes [--since <ISO>] [--until <ISO>] [--store <path>] [--json 1]`: what the wakes of a window did, per cause (agent-org#487). `--since` is NOT rounded to a Monday; without it the
 * window is the last seven days, and `--until` (default: now) ends it.
 */
function parseWakeOutcomesArgs(argv: string[], now: number = Date.now()) {
  const { since, until, store, json } = parseWakeCacheArgs(argv.filter((word) => word !== WAKE_OUTCOMES_FLAG), now);
  return { since, until, store, json };
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) await mainOrReportStop();
