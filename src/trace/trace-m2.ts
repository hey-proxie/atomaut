/**
 * Split out of `src/trace/trace.ts` so every part stays within 500 lines (max-lines burndown, module 63 declarations).,Moved: BUDGET_SPENT, DEFAULT_SINCE_DAYS, GH_ATTEMPTS, LIST_MAX_PAGES, LIST_PAGE, MERGE_SUBJECT, MS_PER_DAY, NOT_HELD, NO_VALIDATORS, Named, PROMPT_LOG_FILES, REST_POOL, RETRYABLE_STATUSES, RETRY_PAUSE_MS, VALIDATED_READS, actorOf, appendPage, askPull, budgetedGh, commandWord, deferralHeldLine, deferralIngestLines, duplicatesLine, flagsOf, ghLedgerFiles, heldFrom, httpStatusOf, ingestFailures, ingestLines, ingestSummary, isOfASession, isSpent, isUnfinished, keepEarliest, kindOfActor, listMergedPulls, listOpenRows, listingStopped, nameOf, namedByKey, namedByWakes, openMergeSection, openRowsWithin, pagedList, parseDuplicatesArgs, pauseMs, pullEventsOf, pullsClosing, readListings, readMoves, readNamed, recordPathOf, replaying, repoOfNamed, reportStop, settledIn, settlesPull, spent, splitHttp, trackerClassOf, waterfallsOf, writeSwimlane, writeSwimlanes. The reasoning each declaration carries moved with it.
 */
// @ts-check

import { writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { defaultStore } from "./otel-receiver.ts";
import { rowsClosedBy } from "../wakes-per-row.ts";
import { MOVES, type TrackerClass } from "./aggregate-m1.ts";
import { rowTracker } from "../row-tracker.ts";
import { declaredRegionFiles } from "../region-paths.ts";
import { toolRepoIn, type ProjectDeclaration } from "../project-config.ts";
import { swimlane } from "./swimlane.ts";
import { ghIngestLines } from "./gh-calls.ts";
import { countingGh, readGithubEvents } from "./github-events.ts";
import { subjectOf, subjectsOf as subjectsOfKey } from "./store.ts";
import { waterfall } from "./waterfall.ts";
import type { PullRequest } from "../wakes-per-row.ts";
import type { Duplicates, TraceEvent } from "./store.ts";
import type { Move } from "./aggregate-m1.ts";
import { isoSeconds, subjectsOf } from "./trace-m1.ts";
import type { DeferralsReport, IngestReport } from "./trace-m1.ts";

export const DEFAULT_SINCE_DAYS = 3;

export const MS_PER_DAY = 24 * 60 * 60 * 1000;

const LIST_PAGE = 100;

const LIST_MAX_PAGES = 30;

const BUDGET_SPENT = "GH_CALLS_SPENT";

export const REST_POOL = "core"; // `X-Ratelimit-Resource` of every endpoint this reads; a reply from any other pool (`search`) is a read that must not be here

const RETRYABLE_STATUSES = new Set([500, 502, 503, 504]); // a server that failed this call and may answer the next; a 4xx (404, 403, 422) is an answer and is never asked again

const GH_ATTEMPTS = 3; // tries of one call, the first included, before the run stops saying so: the 500 of #3700 answered 200 seconds later

const RETRY_PAUSE_MS = 2000; // before the second try; before the third, twice this

/** What this slice does not hold. Printed under every report. */
export const NOT_HELD = "NOT IN THIS STORE YET: the gate's deferral spans from before the first tick that wrote `wake-deferral-log` (#3510; a wait still OPEN is not in it either), the transcripts of Claude Code subagents (`<session>/subagents/`, one level below the sessions read).";

/** The command word of `trace <word> ...`: the first argument that is not the `--` separator. A word is only a command in that place, so `--cause cost` is not one. */
export const commandWord = (argv: string[]) => argv.find((word) => word !== "--");

/** The line the ingest report and `trace duplicates` print: ids on more than one line, then the extra lines they hold. */
export const duplicatesLine = ({ ids, extra }: Duplicates) => `duplicate ids: ${ids.size} (${extra} extra lines)`;

/** The `gh` call ledgers `plugins/github/wrapper/gh` writes (#3466): one per account, in the config directory the wrapper routes that account to. An account that never called has none, and the ingest says so. */
export const ghLedgerFiles = (home: string = homedir()) => [join(home, "workers", "gh"), join(home, "leads", "gh"), join(home, ".config", "gh")].map((dir) => join(dir, "gh-calls.tsv"));

/**
 * The two logs of `prompt:session` sends, beside the wake ledger: a delivery to an idle seat (`prompt-session.ts`, `DIRECT_RECORD_FILE`) and one queued for a busy seat (`wake.ts`,
 * `HANDOFF_QUEUE_FILE`). The names are written out here because both modules are the gate's and heavy to load; `trace-wake-outcome.test.ts` fails when either moves.
 */
export const PROMPT_LOG_FILES = ["prompt-session-direct", "prompt-session-handoffs"];

/**
 * The reads that send the validator they were last given, because their ETag was MEASURED to hold (2026-10-08, #4097): a row's or pull request's own record and a head's check-runs. The timeline is
 * left out on purpose (its body embeds the source issue of every cross-reference, and those moved within 15 seconds on a row nothing had touched), and so are the lists (a paged list's ETag
 * changed within 120 seconds, #4077). Only a call of ONE argument can be one of these: a list carries `-X GET` and its parameters as further arguments.
 */
export const VALIDATED_READS = [/^repos\/[^/]+\/[^/]+\/(?:issues|pulls)\/\d+$/, /^repos\/[^/]+\/[^/]+\/commits\/[0-9a-f]+\/check-runs\?/];

/** The session as one line of the totals: `reviewer-3406` run by Codex is not `reviewer-3406` run by Claude Code */
export const actorOf = (event: TraceEvent) => `${event.session}${event.harness === "codex" ? " (codex)" : ""}`;

/** `Named` is a row, or a pull request of the primary repository (`repo` null) or of a keyed one (its short name). */
type Named = { number: number; isPull: boolean; repo: string | null; };

/** What of GitHub's reading of a subject a run may take as read: `unchanged(path)` is true when the run got a 304 for it, `forget(path)` drops the validator of a subject whose reading did not finish. */
export const NO_VALIDATORS = { unchanged: (_path: string) => false, forget: (_path: string) => {} };

/** A pull request lands as a merge commit (`Merge pull request #n from ...`) or, in the early weeks of the history, as a squash commit whose subject ends `(#n)`. */
const MERGE_SUBJECT = /^Merge pull request #(\d+) |\(#(\d+)\)$/;

export function reportStop(error: unknown) {
  if (!isSpent(error)) throw error;
  console.error((error as Error).message);
  process.exitCode = 1;
}

/** The `--flag value` pairs of `rest`, keyed by the flag's name without its dashes. */
export function flagsOf(rest: string[]): Record<string, string> {
  const flags: Record<string, string> = {};
  for (let index = 0; index < rest.length; index += 2) flags[rest[index].replace(/^--/, "")] = rest[index + 1];
  return flags;
}

/** `trace duplicates [--store <path>]`: any other argument is refused, as `compact-store`'s are. */
export function parseDuplicatesArgs(argv: string[]) {
  const [, ...given] = argv.filter((word) => word !== "--");
  const [flag, value, ...extra] = given;
  const isUnknownArgument = given.length > 0 && (flag !== "--store" || !value || extra.length > 0);
  if (isUnknownArgument) throw new Error(`unknown argument ${given.join(" ")}: trace duplicates [--store <path>]`);
  return { store: value ?? defaultStore() };
}

/**
 * The pull requests of `rowRepo` whose body closes `row`, from the row's own timeline: a pull request that names a row leaves a `cross-referenced` event on it, carrying the pull request
 * and its body. This is the row's timeline, a REST list on the `core` pool, where the search API (30 calls a minute per user) is not used. A mention that closes nothing, or closes another
 * repository's row, is not a link, and a pull request of another repository is not read under `rowRepo`.
 */
export function pullsClosing({ row, rowRepo, gh }: { row: number; rowRepo: string; gh: (args: string[]) => any; }): number[] {
  const { items, reached } = pagedList({ gh, path: `repos/${rowRepo}/issues/${row}/timeline` });
  if (!reached) throw new Error(`gh api repos/${rowRepo}/issues/${row}/timeline: more than ${LIST_MAX_PAGES} pages; refusing to name the pull requests of a row on part of its timeline`);
  const sources = items.filter((event) => event.event === "cross-referenced" && event.source?.issue?.pull_request && String(event.source.issue.repository_url).endsWith(`/repos/${rowRepo}`)).map((event) => event.source.issue);
  return sources.filter((issue) => rowsClosedBy(issue.body ?? "", rowRepo).includes(row)).map((issue) => issue.number);
}

/** The pull request numbered `number`, or `null` on a 404 (it is a row); any other failure throws. */
export function askPull(number: number, rowRepo: string, gh: (args: string[]) => any) {
  try {
    return gh([`repos/${rowRepo}/pulls/${number}`]);
  } catch (cause) {
    if (!/404|Not Found/.test(String((cause as { stderr?: string }).stderr ?? cause))) throw cause;
    return null;
  }
}

/**
 * The waterfall of each row the number names, or of the pull request alone when it closes none. A row's waterfall reads that row's events and the pull requests' that close it.
 */
export function waterfallsOf({ rows, prs, number, events: stored, now }: { rows: number[]; prs: number[]; number: number; events: TraceEvent[]; now: number; }) {
  return subjectsOf({ rows, prs, number, events: stored }).map(({ title, found }) => ({ title, waterfall: waterfall({ events: found, now }) }));
}

/** From when the store holds deferral spans: the log is kept from the first tick that wrote it, so a wait before that is in no record. */
export function deferralHeldLine(everything: TraceEvent[]) {
  const spans = everything.filter((event) => event.kind === "deferral");
  if (spans.length === 0) return "DEFERRAL SPANS HELD: none in the store yet; a wait of this row's is NOT shown as absent, it is unrecorded (name it from the review event, the ledger's delivery and the seat's turns, and mark it inferred)";
  const first = Math.min(...spans.map((event) => event.startedAt ?? event.at));
  return `DEFERRAL SPANS HELD: ${spans.length} ended waits, the earliest started ${isoSeconds(first).slice(0, "YYYY-MM-DD HH:MM".length)}Z; a wait before the first tick that wrote the log is unrecorded, and one still open is not in it`;
}

/** The earliest turn or wake the store holds, per kind of actor, over the whole store: an absence before it is "not read", never "nothing happened". */
export function heldFrom(everything: TraceEvent[]) {
  const first: Map<string, number> = new Map();
  for (const event of everything) if (isOfASession(event)) keepEarliest(first, event);
  const iso = (ms: number) => new Date(ms).toISOString().slice(0, "YYYY-MM-DDTHH:MM".length);
  return [...first].sort(([, a], [, b]) => a - b).map(([kind, at]) => `  ${kind.padEnd(28)} held from ${iso(at)}Z`);
}

function isOfASession({ source }: TraceEvent) {
  return source !== "github" && source !== "gh-ledger" && source !== "deferral-log";
}

function keepEarliest(first: Map<string, number>, event: TraceEvent) {
  const kind = kindOfActor(event);
  first.set(kind, Math.min(first.get(kind) ?? Number.POSITIVE_INFINITY, event.at));
}

/** The KIND of actor, for "since when do we hold its transcripts": a worker or reviewer per row is one kind. */
function kindOfActor(event: TraceEvent) {
  const kind = /^(worker|reviewer)-/.test(event.session) ? event.session.split("-")[0] : event.session.replace(/^unnamed:.*/, "unnamed (no order named it)").replace(/^codex:.*/, "other directory");
  return `${kind}${event.harness === "codex" ? " (codex)" : ""}`;
}

/** The transcript half of the footer: what this run read, and from when the state holds the transcripts, so an absence before that is not read as "nothing happened". */
export function ingestLines(ingested: IngestReport) {
  const iso = (ms: number) => new Date(ms).toISOString().slice(0, "YYYY-MM-DDTHH:MM".length);
  const lines = [`ingested ${ingested.read} transcripts (${ingested.bytesRead} bytes read; ${ingested.unchanged} unchanged since the last run); ${ingested.unreadableLines} unreadable lines; `
    + `${ingested.failed.length} files failed${ingested.failed.map((f) => `\n  ${f}`).join("")}`];
  lines.push(`${ingested.codexRead} of those were Codex reviewer sessions (read from ~/.codex/sessions, never written)`);
  if (ingested.coldStart) lines.push(`COLD START (every transcript in the window read from its first byte): ${ingested.coldStart}`);
  for (const reason of ingested.reread) lines.push(`read again from byte 0: ${reason}`);
  if (ingested.heldBack > 0) lines.push(`${ingested.heldBack} messages written in the last 5 minutes are held back to the next run (a message may still be gaining blocks, and its turn is built from the last)`);
  if (ingested.ghCalls) lines.push(...ghIngestLines(ingested.ghCalls));
  if (ingested.deferrals) lines.push(...deferralIngestLines(ingested.deferrals));
  lines.push(`TRANSCRIPT STATE: holds each transcript from the run that first read it, the first run being ${iso(ingested.firstRunAt)}Z over transcripts modified after ${iso(ingested.firstRunSince)}Z. `
    + "A transcript is read from its first byte then, but one last modified before that window is not in the store: absence before it is not \"nothing happened\".");
  return lines;
}

/** The deferral half of the ingest footer. */
function deferralIngestLines(report: DeferralsReport) {
  const lines = [`deferral logs: ${report.read} read, ${report.unchanged} unchanged since the last run, ${report.spans} spans, ${report.added} new to the store`];
  for (const file of report.absent) lines.push(`  no log at ${file}: the gate has not ticked since it began writing one, so NO deferral span is held`);
  for (const file of report.failed) lines.push(`  failed: ${file}`);
  for (const reason of report.reread) lines.push(`  read again from byte 0: ${reason}`);
  return lines;
}

export function openMergeSection(line: string, { rowRepo, seen, paths }: { rowRepo: string; seen: Set<string>; paths: Map<string, string[]>; }): string[] | null {
  const [sha, ...subject] = line.slice("@@\t".length).split("\t");
  const found = MERGE_SUBJECT.exec(subject.join("\t"));
  const number = found?.[1] ?? found?.[2];
  const section: string[] | null = number && !seen.has(sha) ? [] : null;
  seen.add(sha);
  if (number && section) paths.set(`${rowRepo}#${number}`, section);
  return section;
}

/**
 * The time each package's move row closed (#3967), from the row itself: one counted call each, made with `gh`. A stop of the budget leaves `at` null, printed `not held`, never a guess; any other failure is thrown.
 * The rows are those of the one project the packages left, which declares both of them in `code`. Any other project has no row of those numbers in `rowRepo`: nothing is asked and no move is reported (HEY-8).
 */
export function readMoves({ rowRepo, code, gh }: { rowRepo: string; code: readonly { repo: string }[]; gh: (args: string[]) => any; }): Move[] {
  const declaresBoth = MOVES.every((move) => code.some(({ repo }) => repo === move.repo));
  return (declaresBoth ? MOVES : []).map((move) => {
    try {
      const closedAt = gh([`repos/${rowRepo}/issues/${move.row}`]).closed_at;
      return { ...move, at: closedAt ? Date.parse(closedAt) : null };
    } catch (error) {
      if (isSpent(error)) return { ...move, at: null };
      throw new Error(`gh api repos/${rowRepo}/issues/${move.row}: could not read when the move closed`, { cause: error });
    }
  });
}

export function trackerClassOf(body: string | null | undefined, declaration: ProjectDeclaration): TrackerClass {
  if (typeof body !== "string") return "unclassified";
  const { tracker, unreadable } = rowTracker(declaredRegionFiles(body), declaration, declaration.tracker);
  if (unreadable) return "unclassified";
  return tracker.repo === toolRepoIn(declaration.tracker) ? "org" : "product";
}

/** The rate-limit headers of a `gh api -i` reply and its body. A pool's `Remaining` is read off a REAL call, never off `rate_limit`, which has reported a full pool during an outage. */
export function splitHttp(text: string) {
  const [head, ...rest] = text.split(/\r?\n\r?\n/);
  const header = (name: string) => new RegExp(`^${name}:\\s*(.+?)\\s*$`, "im").exec(head)?.[1];
  const remaining = Number(header("x-ratelimit-remaining")); // NaN when the header is absent: no reading, which is not a reading of zero
  return { rate: Number.isNaN(remaining) ? null : { remaining, resource: header("x-ratelimit-resource") ?? null }, body: rest.join("\n\n") };
}

/**
 * What the run must know before it can place a single week: the merged pull requests of every code repository, then which rows are open. Both are counted calls. Without the pull
 * requests there is no list of merged rows, so a stop (the budget, or the floor) that cannot list them is an ERROR (a partial list would print smaller weeks); the open rows are optional, and a stop
 * before them leaves them unknown (`null`, printed `not asked`).
 */
export function readListings({ repos, rowRepo, window, gh, budget }: { repos: string[]; rowRepo: string; window: { from: number; to: number; }; gh: ReturnType<typeof budgetedGh>; budget: number; }) {
  try {
    const pulls = repos.flatMap((repo) => listMergedPulls({ repo, window, gh }));
    return { pulls, openRows: openRowsWithin({ rowRepo, gh }) };
  } catch (cause) {
    if (!isSpent(cause)) throw cause;
    throw listingStopped({ gh, budget, cause });
  }
}

/**
 * Merged pull requests of one repository in the window, one counted call per page of the pull requests list, NEWEST UPDATE FIRST, read until a page reaches a pull request last updated
 * before the window: a pull request merged in the window was updated at or after its merge, so none can be further down. This is the REST list on the `core` pool; the search API it replaces
 * (30 calls a minute per user, 1,000 results at most) is not used. A list that is not finished in LIST_MAX_PAGES is REFUSED, not cut short, because a week missing its pull requests
 * prints as a smaller week: `--since` is narrowed instead.
 */
export function listMergedPulls({ repo, window, gh }: { repo: string; window: { from: number; to: number; }; gh: (args: string[]) => any; }): PullRequest[] {
  const { items, reached } = pagedList({ gh, path: `repos/${repo}/pulls`, params: ["state=closed", "sort=updated", "direction=desc"], done: (page) => page.some((pull) => Date.parse(pull.updated_at) < window.from) });
  if (!reached) throw new Error(`${repo} has more than ${LIST_MAX_PAGES * LIST_PAGE} closed pull requests updated since ${new Date(window.from).toISOString()}; a list cut short would print smaller weeks, so narrow --since`);
  const inWindow = items.filter((pull) => pull.merged_at && Date.parse(pull.merged_at) >= window.from && Date.parse(pull.merged_at) <= window.to);
  inWindow.sort((a, b) => Date.parse(a.merged_at) - Date.parse(b.merged_at) || a.number - b.number); // the list is in order of UPDATE, which moves between two runs; the report's tied lines follow this order
  return inWindow.map((pull) => ({ repo, number: pull.number, createdAt: pull.created_at, mergedAt: pull.merged_at, body: pull.body ?? "" }));
}

/** The error of a run that a stop kept from listing the merged pull requests: what stopped it, and what to do. It carries the stop's code, so the entry point prints it without a stack. */
function listingStopped({ gh, budget, cause }: { gh: ReturnType<typeof budgetedGh>; budget: number; cause: unknown; }) {
  const reason = gh.stopped?.reason;
  const why = reason === "floor" ? `stopped at the floor: ${gh.stopped?.message} to list the merged pull requests` : reason === "failure" ? `${gh.stopped?.message}, listing the merged pull requests` : `--calls ${budget} is too small to list the merged pull requests`;
  const remedy = reason === "floor" ? "wait for the pool to refill" : reason === "failure" ? "run it again" : "raise --calls";
  return Object.assign(new Error(`${why} (${gh.calls} made): no week can be placed without that list, and a part of it would print smaller weeks; ${remedy}`, { cause }), { code: BUDGET_SPENT });
}

function openRowsWithin({ rowRepo, gh }: { rowRepo: string; gh: ReturnType<typeof budgetedGh>; }): number[] | null {
  try {
    return listOpenRows({ rowRepo, gh });
  } catch (error) {
    if (isSpent(error)) return null;
    throw error;
  }
}

export const isSpent = (error: any) => error?.code === BUDGET_SPENT;

/**
 * `gh` that makes at most `budget` calls and counts every one (a failed call is still a call). The (budget+1)th THROWS, before it is made, with `code: GH_CALLS_SPENT`: the budget is
 * checked per CALL, because one pull request costs several (the issue, each page of its timeline, a check-runs list per head), so a check per pull request can be overshot by all of them.
 * It PACES: a call waits until `gapMs` have passed since the last one ended. It stops at a FLOOR: when the reply last read carried an `X-Ratelimit-Remaining` under `floor`, the next call
 * throws the same code with `reason: "floor"`, before it is made. And it refuses a reply whose pool is not `core`, one that names no pool included (the search API's 30 a minute is the limit this exists to keep off).
 * A 5xx reply (RETRYABLE_STATUSES) is tried again after a pause, up to GH_ATTEMPTS in all, and EVERY try is a counted, paced and floor-checked call; the last failure throws the same code with
 * `reason: "failure"` and the url and status in its message, so a reader stops there as it stops at the budget and what was read before it is kept. Any other failure is thrown as it came.
 * `.stopped` says which of the three stops ended the run, or `null`.
 */
export function budgetedGh({ gh, budget, floor = 0, gapMs = 0, pause = pauseMs, clock = Date.now }: { gh: ((args: string[]) => any) & { rate?: { remaining: number; resource: string | null; } | null; }; budget: number; floor?: number; gapMs?: number; pause?: (ms: number) => void; clock?: () => number; }): ((args: string[]) => any) & { calls: number; stopped: { reason: "budget" | "floor" | "failure"; message: string; } | null; } {
  const counted = countingGh(gh);
  let lastEnd: number | null = null;
  let stopped: { reason: "budget" | "floor" | "failure"; message: string; } | null = null;
  const stop = (message: string, reason: "budget" | "floor" | "failure") => {
    stopped = { reason, message };
    return spent(message, reason);
  };
  const attempt = (args: string[]) => {
    if (counted.calls >= budget) throw stop(`--calls ${budget} is spent`, "budget");
    const left = gh.rate?.remaining;
    if (left !== undefined && left < floor) throw stop(`X-Ratelimit-Remaining is ${left}, under the floor of ${floor}`, "floor");
    if (lastEnd !== null && clock() - lastEnd < gapMs) pause(gapMs - (clock() - lastEnd));
    return countedAndTimed(args);
  };
  const countedAndTimed = (args: string[]) => {
    try {
      return counted(args);
    } finally {
      lastEnd = clock();
    }
  };
  const bounded = (args: string[]) => {
    let reply: any;
    for (let tried = 1; reply === undefined; tried += 1) {
      try {
        reply = attempt(args);
      } catch (error) {
        pauseForRetry(error, { args, tried });
      }
    }
    const pool = gh.rate?.resource ?? null;
    if (pool !== REST_POOL) throw new Error(`a reply came from ${pool === null ? "no named pool (X-Ratelimit-Resource is absent)" : `the "${pool}" pool`}, not "${REST_POOL}": ${args.join(" ")} must not be read by this report, because a pool that is not named cannot be known not to be the search API (30 calls a minute per user)`);
    return reply;
  };
  const pauseForRetry = (error: unknown, { args, tried }: { args: string[]; tried: number; }) => {
    const status = httpStatusOf(error);
    if (status === null || !RETRYABLE_STATUSES.has(status)) throw error;
    if (tried >= GH_ATTEMPTS) throw stop(`stopped at gh api ${args.join(" ")}: HTTP ${status} after ${tried} attempts`, "failure");
    pause(RETRY_PAUSE_MS * tried);
  };
  return Object.defineProperties(bounded, { calls: { get: () => counted.calls }, stopped: { get: () => stopped } }) as typeof bounded & { calls: number; stopped: { reason: "budget" | "floor" | "failure"; message: string; } | null; };
}

const pauseMs = (ms: number) => void Atomics.wait(new Int32Array(new SharedArrayBuffer(Int32Array.BYTES_PER_ELEMENT)), 0, 0, ms);

const spent = (message: string, reason: "budget" | "floor" | "failure") => Object.assign(new Error(message), { code: BUDGET_SPENT, reason });

/**
 * The HTTP status a failed `gh api` call reports, or `null` when its error names none (a missing binary, a malformed reply). `gh` says it on stderr as `(HTTP 500)`, and with `-i` the reply
 * on stdout opens with `HTTP/2.0 500`.
 */
export function httpStatusOf(error: any): number | null {
  const named = /\bHTTP(?:\/[\d.]+)? (\d{3})\b/.exec(`${error?.stderr ?? ""}\n${error?.message ?? ""}\n${String(error?.stdout ?? "").split("\n", 1)[0]}`);
  return named === null ? null : Number(named[1]);
}

/** The rows GitHub says are open now, one counted call per page, pull requests (which the issues endpoint also lists) left out. */
export function listOpenRows({ rowRepo, gh }: { rowRepo: string; gh: (args: string[]) => any; }): number[] {
  const { items, reached } = pagedList({ gh, path: `repos/${rowRepo}/issues`, params: ["state=open"] });
  if (!reached) throw new Error(`gh api repos/${rowRepo}/issues: more than ${LIST_MAX_PAGES} pages; refusing to call a row open on part of the list`);
  return items.filter((item) => !item.pull_request).map((item) => item.number);
}

/**
 * Every item of a REST list, one counted call per page, until a page comes back short (the end of the list), `done` says the pages read hold what was wanted, or LIST_MAX_PAGES have been
 * read: that last is `reached: false`, and a caller must refuse it rather than print a list that stops part way without saying so.
 */
function pagedList({ gh, path, params = [], done = () => false }: { gh: (args: string[]) => any; path: string; params?: string[]; done?: (page: any[]) => boolean; }): { items: any[]; reached: boolean; } {
  const items: any[] = [];
  for (let page = 1; page <= LIST_MAX_PAGES; page += 1) {
    const reply = appendPage(items, gh(["-X", "GET", path, ...params.flatMap((param) => ["-f", param]), "-f", `per_page=${LIST_PAGE}`, "-f", `page=${page}`]), path);
    if (reply.length < LIST_PAGE || done(reply)) return { items, reached: true };
  }
  return { items, reached: false };
}

function appendPage(items: any[], reply: unknown, path: string): any[] {
  if (!Array.isArray(reply)) throw new Error(`gh api ${path}: the reply carried no list where one was expected`);
  items.push(...reply);
  return reply;
}

export function isUnfinished({ pull, rows }: { pull: boolean; rows: number[]; }) {
  return pull || rows.length > 0;
}

/**
 * A ROW whose own record answers 304 and whose `filed` event the store holds has nothing new in its timeline: every event the store takes from it (a label, a claim comment, a close) moves the
 * issue's ETag, so its timeline read (51 of the 105 calls a map render spent on the subjects the wakes name, #4097) is skipped. A pull request is read whole: a check-run finishing moves no ETag of the pull request.
 */
export function readNamed({ subject, rowRepo, gh, filedRows, validators }: { subject: Named; rowRepo: string; gh: (args: string[]) => any; filedRows: Set<number>; validators: typeof NO_VALIDATORS; }) {
  if (subject.isPull) return pullEventsOf({ pull: { number: subject.number, repo: repoOfNamed({ subject, rowRepo }) }, rowRepo, gh });
  const path = recordPathOf({ subject, rowRepo });
  const reply = gh([path]);
  if (validators.unchanged(path) && filedRows.has(subject.number)) return [];
  return readGithubEvents({ rows: [subject.number], prs: [], repo: rowRepo, gh: replaying({ path, reply, gh }) });
}

/** The answer already in hand for `path`, so a read that was made once to ask a question is not made again to answer it. */
const replaying = ({ path, reply, gh }: { path: string; reply: any; gh: (args: string[]) => any; }) => (args: string[]) => (args.length === 1 && args[0] === path ? reply : gh(args));

/** The path of the record a subject's reading starts from, which is the key its validator is kept under: `pulls/N` for a pull request, `issues/N` for a row. */
export const recordPathOf = ({ subject, rowRepo }: { subject: Named; rowRepo: string; }) => `repos/${repoOfNamed({ subject, rowRepo })}/${subject.isPull ? "pulls" : "issues"}/${subject.number}`;

/** The repository a named subject lives in: the row repository unless the wake named another of the owner's. */
const repoOfNamed = ({ subject, rowRepo }: { subject: Named; rowRepo: string; }) => (subject.repo === null ? rowRepo : `${rowRepo.split("/")[0]}/${subject.repo}`);

/** One pull request's own events, tagged with its repository's short name when it is a keyed repository's (how the store keeps `repo`). */
export function pullEventsOf({ pull, rowRepo, gh }: { pull: { number: number; repo: string; }; rowRepo: string; gh: (args: string[]) => any; }) {
  const events = readGithubEvents({ rows: [], prs: [pull.number], repo: pull.repo, gh });
  return pull.repo === rowRepo ? events : events.map((event) => ({ ...event, repo: pull.repo.split("/")[1] }));
}

/**
 * The rows and pull requests the wakes of the window name, each once, in the order a wake first named it. The oldest first, so that when the budget stops the reading it is the newest wakes that stay unexplained.
 */
export function namedByWakes(held: TraceEvent[], since: number) {
  const wakes = held.filter((event) => event.kind === "wake" && event.causeKey && event.at >= since).sort((a, b) => a.at - b.at);
  return [...new Map(wakes.flatMap((wake) => namedByKey(String(wake.causeKey))).map((subject) => [nameOf(subject), subject])).values()];
}

/** The rows and pull requests ONE ledger key names, the way `aggregate.ts` reads it, so what is read here is what a repeat is judged by. A key naming none (`ready-queue-empty`) names none. */
function namedByKey(key: string): Named[] {
  const named = { ...subjectOf(key), ...subjectsOfKey(key) };
  const numbers = (list: unknown[]) => list.filter((number) => typeof number === "number");
  return [
    ...numbers([named.row, ...(named.rows ?? [])]).map((number) => ({ number, isPull: false, repo: null })),
    ...numbers([named.pr, ...(named.prs ?? [])]).map((number) => ({ number, isPull: true, repo: named.repo ?? null })),
  ];
}

/** What a reading can no longer change: a row that was closed, a pull request that was merged or closed. A subject with none of these is open, so its record grows and a stored reading may be stale. */
export function settledIn(held: TraceEvent[]) {
  const github = held.filter((event) => event.source === "github");
  return new Set([
    ...github.flatMap(({ kind, row }) => (kind === "closed" && typeof row === "number" ? [nameOf({ number: row, isPull: false, repo: null })] : [])),
    ...github.flatMap(({ kind, pr, repo }) => (settlesPull(kind) && typeof pr === "number" ? [nameOf({ number: pr, isPull: true, repo: repo ?? null })] : [])),
  ]);
}

/** Which row or pull request, as one string: the form `githubEventsOfMerged` keeps its `merged` set in. */
export const nameOf = ({ number, isPull, repo }: Named) => (isPull ? `${repo ?? "primary"}#${number}` : `row ${number}`);

/**
 * Whether the event settles the pull request it names: it was merged, or it was closed. PURE.
 * @param kind the event's kind
 * @returns whether the event settles its pull request
 */
function settlesPull(kind: string): boolean {
  return kind === "merged" || kind === "closed";
}

/** The first turn after each wake needs the transcripts and the wake ledger and nothing from GitHub, so it makes no `gh` call. */
/**
 * `--html --out <path>`: one page, the swimlane of the row. A number that names several rows (a pull request closing two) writes one page per row, the row's number before the extension, so none overwrites another.
 */
export function writeSwimlanes({ out, subjects, now, github }: { out: string; subjects: { title: string; found: TraceEvent[]; }[]; now: number; github: { calls: number; read: number; added: number; }; }) {
  const several = subjects.length > 1;
  for (const subject of subjects) {
    const path = several ? out.replace(/(\.html?)?$/, `-${subject.title.replace(/\W+/g, "-")}$1`) : out;
    writeSwimlane(subject, { path, now, github });
  }
}

function writeSwimlane({ title, found }: { title: string; found: TraceEvent[]; }, { path, now, github }: { path: string; now: number; github: { calls: number; added: number; }; }) {
  writeFileSync(path, swimlane({ events: found, now, title }));
  console.log(`wrote ${path}: the swimlane of ${title}, ${found.length} events; GitHub: ${github.calls} REST calls (gh api), ${github.added} events new to the store`);
}

/** What `--ingest` prints: one line (read, unchanged, added, failed), the failed files under it, and a cold start said as one. `added` is every kind of event the run appended. */
export function ingestSummary(ingested: IngestReport): string[] {
  const added = ingested.added + (ingested.ghCalls?.added ?? 0) + (ingested.deferrals?.added ?? 0);
  const failures = ingestFailures(ingested);
  return [`ingest: ${ingested.read} transcripts read, ${ingested.unchanged} unchanged, ${added} events added, ${failures.length} failed`
    + `${ingested.heldBack > 0 ? `, ${ingested.heldBack} messages held back (written in the last 5 minutes)` : ""}`,
  ...failures.map((failure) => `  failed: ${failure}`), ...(ingested.coldStart ? [`  COLD START: ${ingested.coldStart}`] : [])];
}

/**
 * Every file the run could not read, across the three sources it ingests: the transcripts, the `gh` call ledgers and the deferral logs each report their own `failed`, and a clock that
 * counted only the first would stay green over a ledger it was not ingesting. A file that is merely absent is not a failure (a host with no Codex, no deferral log yet).
 */
export function ingestFailures(ingested: IngestReport): string[] {
  return [...ingested.failed, ...(ingested.ghCalls?.failed ?? []), ...(ingested.deferrals?.failed ?? []), ...(ingested.outcomes?.failed ?? [])];
}
