#!/usr/bin/env node
// @ts-check
// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// command: wakes:per-row -- how many model turns the org started for each merged row, and what they cost in bytes (a11ign/a11ign#3452, chairman 2026-10-04).
/**
 * Measure stays pure, so the test runs it on fixtures and never reads `~/.claude`. The only host reads are the code host's rows, through `rows()`.
 * Never `await` at top level here: `main` imports `trace`, which imports this module back, so the import waits on a module that waits on it and node exits 13 with nothing printed.
 */
import { readdirSync, readFileSync, realpathSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { rows } from "../plugins/rows.ts";
import { reviewerTarget } from "../ticket-mode/outcomes/session-subject.ts";
import { MS_PER_DAY, renderReading, report, rowName } from "../wakes-per-row/reading-report.ts";
import { readOneTranscript } from "../wakes-per-row/transcript-reading.ts";
import { parseLedger, wakesBySession } from "../wakes-per-row/ledger-matching.ts";
import { emptyReadingsOf, placeWakes } from "../wakes-per-row/wake-placement.ts";
import { refOf, rowRef, rowsClosedInTrackers } from "../wakes-per-row/closing-rows.ts";

import type { Instance, LedgerEntry, MergedRow, PullRequest, RowRef, TrackerRef, Transcript, UnreadClaims } from "../wakes-per-row/wakes-types.ts";

export { DEFINITIONS, compareReadings, dailyMeans, mean, median, renderReading } from "../wakes-per-row/reading-report.ts";
export { rowName } from "../wakes-per-row/reading-report.ts";
export { isWake, parseTranscript } from "../wakes-per-row/transcript-reading.ts";
export { matchLedger, parseLedger } from "../wakes-per-row/ledger-matching.ts";
export type { Instance, LedgerEntry, MergedRow, PullRequest, RowReading, RowRef, SessionWake, TrackerRef, Transcript, UnreadClaims, Wake } from "../wakes-per-row/wakes-types.ts";
export { rowsClosedBy, rowsClosedInTrackers } from "../wakes-per-row/closing-rows.ts";
export { workerRowFor } from "../wakes-per-row/wake-placement.ts";


/** `reviewerTarget` lives in a leaf of `ticket-mode/outcomes/` (ADR 0019 step 3), so ticket mode's Codex reader names a reviewer's session without this module; it stays importable from here. */
export { reviewerTarget };

const GH_TIMEOUT_MS = 120 * 1000;
const SEARCH_PAGE = 100;
const CLAIM_MARKER = "<!-- row-claim: claim record -->";

/**
 * One entry per row closed by a merged pull request. A row two pull requests close is read at its LAST merge, in that pull request's repository, and its
 * `lastOpenedAt` is the latest opening: "the work was already open" is true from the FIRST opening, which is `firstOpenedAt`.
 * @param pulls the list of PullRequest
 * @param window by merge time
 * @param window.from the number
 * @param window.to the number
 * @param rowRepo the repository the rows live in
 */
export function mergedRows(pulls: PullRequest[], window: { from: number; to: number; }, rowRepo: string) {
  return mergedTrackerRows(pulls, window, [{ key: "", repo: rowRepo }]);
}

/**
 * `mergedRows` over every declared tracker (#4080): the same number in two trackers is TWO rows, told apart by `key`, which an entry of the project's own tracker
 * does not carry, so a reading of one tracker is the one it always was.
 * @param pulls the list of PullRequest
 * @param window by merge time
 * @param window.from the number
 * @param window.to the number
 * @param trackers the declared trackers
 */
export function mergedTrackerRows(pulls: PullRequest[], window: { from: number; to: number; }, trackers: TrackerRef[]) {
  const rows: Map<RowRef, { row: number; key?: string; repo: string; pulls: number[]; firstOpenedAt: number; lastOpenedAt: number; mergedAt: number; }> = new Map();
  for (const pull of pulls) recordPullRows(rows, pull, trackers);
  return [...rows.values()].filter((entry) => entry.mergedAt >= window.from && entry.mergedAt < window.to);
}

function recordPullRows(rows: Map<RowRef, MergedRow>, pull: PullRequest, trackers: TrackerRef[]) {
  const mergedAt = Date.parse(pull.mergedAt);
  const openedAt = Date.parse(pull.createdAt);
  for (const { key, row } of rowsClosedInTrackers(pull.body, trackers)) {
    const ref = rowRef(key, row);
    rows.set(ref, mergedRowOf(rows.get(ref), { key, row, pull, openedAt, mergedAt }));
  }
}

function mergedRowOf(known: MergedRow | undefined, { key, row, pull, openedAt, mergedAt }: { key: string; row: number; pull: PullRequest; openedAt: number; mergedAt: number; }): MergedRow {
  const keyed = key === "" ? {} : { key };
  return known ? laterMerge(known, { repo: pull.repo, number: pull.number, openedAt, mergedAt }) : { row, ...keyed, repo: pull.repo, pulls: [pull.number], firstOpenedAt: openedAt, lastOpenedAt: openedAt, mergedAt };
}
function laterMerge(known: { repo: string; pulls: number[]; firstOpenedAt: number; lastOpenedAt: number; mergedAt: number; row: number; key?: string; }, next: { repo: string; number: number; openedAt: number; mergedAt: number; }) {
  const later = next.mergedAt > known.mergedAt;
  return {
    ...known,
    repo: later ? next.repo : known.repo,
    mergedAt: later ? next.mergedAt : known.mergedAt,
    pulls: [...known.pulls, next.number],
    firstOpenedAt: Math.min(known.firstOpenedAt, next.openedAt),
    lastOpenedAt: Math.max(known.lastOpenedAt, next.openedAt),
  };
}

/**
 * The repositories to read and the trackers rows live in come from the project's declaration: this tool names no project. What reads the host's
 * declarations is imported here, so that importing this file for its parsers reads none.
 */
export async function main() {
  const { window, repos: flagged, json } = parseArgs(process.argv.slice(2));
  const reading = await measureWindow(window, flagged);
  console.log(json ? JSON.stringify(reading, null, 2) : renderReading(reading));
}

async function measureWindow(window: { from: number; to: number; }, flagged: string[] | null) {
  const { homeProjectDeclaration } = await import("../project/project-config.ts");
  const { stateEntryPath } = await import("../host/host-config.ts");
  const declaration = homeProjectDeclaration();
  const trackers = declaration.tracker.map(({ key, repo }) => ({ key, repo }));
  const rowRepo = (trackers.find((tracker) => tracker.key === "") as TrackerRef).repo;
  const repos = flagged ?? declaration.code.map((code) => code.repo);
  const cache = stateEntryPath("");
  const pulls = (await Promise.all(repos.map((repo) => readMergedPulls(repo, window)))).flat();
  return readAndMeasure({ window, pulls, trackers, rowRepo, cache });
}

function readAndMeasure({ window, pulls, trackers, rowRepo, cache }: { window: { from: number; to: number; }; pulls: PullRequest[]; trackers: TrackerRef[]; rowRepo: string; cache: string; }) {
  const { claimedAt, unreadClaims } = readClaims(mergedTrackerRows(pulls, window, trackers), trackers);
  const { instances, skipped } = readInstances(cache);
  return measure({
    window, pulls, claimedAt, rowRepo, trackers, unreadClaims,
    transcripts: readTranscripts(join(homedir(), ".claude", "projects"), window.from),
    ledger: parseLedger(readFileSync(join(cache, "wake-ledger"), "utf8")),
    instances, unreadInstances: skipped,
    codexRollouts: countCodexRollouts(join(homedir(), ".codex", "sessions"), window),
  });
}

export function parseArgs(argv: string[]) {
  const flags: Record<string, string> = {};
  for (let index = 0; index < argv.length; index += 2) flags[argv[index].replace(/^--/, "")] = argv[index + 1];
  if (!flags.from || !flags.to) throw new Error("usage: wakes-per-row --from <ISO> --to <ISO> [--repos a/b,c/d] [--json 1]");
  const from = Date.parse(flags.from);
  const to = Date.parse(flags.to);
  if (Number.isNaN(from) || Number.isNaN(to) || from >= to) throw new Error(`--from and --to must be ISO times with from < to (got ${flags.from} .. ${flags.to})`);
  return { window: { from, to }, repos: flags.repos ? flags.repos.split(",") : null, json: flags.json === "1" };
}

/**
 * Codex reviewer rollouts delivered in the window, counted by the date in their path: they carry no org session name, so they are a line of their own.
 * @param root the Codex sessions directory
 * @param window the window, by merge time
 * @param window.from the window's start, in milliseconds
 * @param window.to the window's end, in milliseconds
 */
export function countCodexRollouts(root: string, window: { from: number; to: number; }) {
  let count = 0;
  for (let day = Math.floor(window.from / MS_PER_DAY) * MS_PER_DAY; day < window.to; day += MS_PER_DAY) {
    count += rolloutsOfDay(root, day);
  }
  return count;
}

function rolloutsOfDay(root: string, day: number): number {
  const [year, month, date] = new Date(day).toISOString().slice(0, "YYYY-MM-DD".length).split("-");
  try {
    return readdirSync(join(root, year, month, date)).filter((name) => name.startsWith("rollout-")).length;
  } catch (cause) {
    if ((cause as NodeJS.ErrnoException).code !== "ENOENT") throw cause;
    return 0;
  }
}

/**
 * Instances from the two org records: `spare-cycles` (one line per ending) and `spare-instances.json` (the live ones).
 * @param cache
 * A `spare-cycles` line that does not parse (a torn or concurrent append leaves a run of NUL bytes, agent-org#1122) is SKIPPED and COUNTED in `skipped`, so one bad line
 * does not abort the whole aggregate; the reading names the count.
 * @returns `rows` are what the org recorded: bare numbers of the project's own tracker today, and `key#n` for a keyed one the day it records them
 */
export function readInstances(cache: string): { instances: Instance[], skipped: number } {
  const instances: Instance[] = [];
  let skipped = 0;
  for (const line of readFileSync(join(cache, "spare-cycles"), "utf8").split("\n").filter(Boolean)) {
    const cycle = parseCycleLine(line);
    if (cycle === null) skipped += 1;
    else instances.push(endedInstanceOf(cycle.parsed));
  }
  instances.push(...liveInstancesOf(cache));
  return { instances, skipped };
}

type EndedCycle = { role: string; at: number; rows?: RowRef[]; row?: RowRef; };

function parseCycleLine(line: string): { parsed: EndedCycle; } | null {
  try {
    return { parsed: JSON.parse(line) };
  } catch {
    return null;
  }
}

function endedInstanceOf(ended: EndedCycle): Instance {
  const rows = ended.rows ?? (ended.row ? [ended.row] : []);
  return { session: ended.role, rows, spawnedAt: null, endedAt: ended.at };
}

function liveInstancesOf(cache: string): Instance[] {
  const live = JSON.parse(readFileSync(join(cache, "spare-instances.json"), "utf8"));
  return Object.entries((live as Record<string, { spawnedAt: number, rows: RowRef[] }>)).map(([session, instance]) => ({ session, rows: instance.rows, spawnedAt: instance.spawnedAt, endedAt: null }));
}


/**
 * Every Claude transcript touched since the window opened, subagent transcripts excluded (a subagent is not woken by the org).
 * @param root the projects directory
 * @param since the window's start, in milliseconds
 */
export function readTranscripts(root: string, since: number): Transcript[] {
  const found: Transcript[] = [];
  for (const dir of readdirSync(root, { withFileTypes: true }).filter((entry) => entry.isDirectory())) {
    readdirSync(join(root, dir.name)).filter((file) => file.endsWith(".jsonl")).forEach((name) => {
      const file = join(root, dir.name, name);
      if (statSync(file).mtimeMs < since) return;
      found.push(readOneTranscript(file));
    });
  }
  return found;
}

/**
 * The claim time of every merged row, each read from ITS OWN tracker's repository (#4080). A read that fails is recorded once per tracker, naming it, and leaves the
 * row `null` ("from the instance's start", as a failed read always did), so one tracker's refusal never hides the other's rows.
 * @param rows the list of object with `row`, `key`
 * @param trackers the list of TrackerRef
 * @param read the reader of one row's claim time, which a test replaces so it reads no GitHub
 */
export function readClaims(rows: { row: number; key?: string; }[], trackers: TrackerRef[], read: (row: number, repo: string) => number | null = readClaimedAt): { claimedAt: Map<RowRef, number | null>; unreadClaims: UnreadClaims[]; } {
  const claimedAt: Map<RowRef, number | null> = new Map();
  const unread: Map<string, UnreadClaims> = new Map();
  for (const entry of rows) readClaimOf({ entry, trackers, read, claimedAt, unread });
  return { claimedAt, unreadClaims: [...unread.values()] };
}

function readClaimOf({ entry, trackers, read, claimedAt, unread }: { entry: { row: number; key?: string; }; trackers: TrackerRef[]; read: (row: number, repo: string) => number | null; claimedAt: Map<RowRef, number | null>; unread: Map<string, UnreadClaims>; }): void {
  const tracker = trackers.find((candidate) => candidate.key === (entry.key ?? ""));
  if (tracker) readTrackerClaim({ entry, tracker, read, claimedAt, unread });
}

function readTrackerClaim({ entry, tracker, read, claimedAt, unread }: { entry: { row: number; key?: string; }; tracker: TrackerRef; read: (row: number, repo: string) => number | null; claimedAt: Map<RowRef, number | null>; unread: Map<string, UnreadClaims>; }): void {
  try {
    claimedAt.set(refOf(entry), read(entry.row, tracker.repo));
  } catch (cause) {
    claimedAt.set(refOf(entry), null);
    rememberUnread(unread, trackerName(tracker), cause);
  }
}

function trackerName(tracker: TrackerRef): string {
  return tracker.key === "" ? tracker.repo : `${tracker.key} (${tracker.repo})`;
}

function rememberUnread(unread: Map<string, UnreadClaims>, name: string, cause: unknown): void {
  if (!unread.has(name)) unread.set(name, { tracker: name, reason: (cause instanceof Error ? cause.message : String(cause)).split("\n")[0] });
}

/**
 * When a row was claimed: the claim record the claim writes. `null` when the row has no claim record; a read that FAILS throws, because "no record" and "could not
 * read it" are different answers (`readClaims` records the second against the tracker it came from).
 * @param row the row's number
 * @param rowRepo the repository the row lives in
 */
export function readClaimedAt(row: number, rowRepo: string): number | null {
  const first = rows().firstCommentTimeStartingWith({ repo: rowRepo, number: row, prefix: CLAIM_MARKER, pageSize: SEARCH_PAGE, run: gh });
  return first ? Date.parse(first) : null;
}

/**
 * GitHub is read through `gh api` only, on the REST pool: `gh pr list` spends the GraphQL pool, which an exhausted session cannot read.
 * @param args the arguments of the `gh` call
 */
function gh(args: string[]): string {
  return rows().ownRunWithin(GH_TIMEOUT_MS)(args);
}

/**
 * Merged pull requests of one repository in the window, from the pull-requests LIST (`core` pool), through the one reader `trace` uses. Not the search API (30 calls a minute per user,
 * 1,000 results at most, cut short without saying so): a window the list cannot finish in its page limit is REFUSED rather than read part way. The list is newest-update first and the
 * limit counts every pull request updated since `from`, not only those merged before `to`, so the remedy is a LATER `--from`, which the reader's own message calls `--since`.
 * @param repo the string
 * @param window the object with `from`, `to`
 * @param window.from The list is newest-update first and the limit counts every pull request updated since `from`, not only those merged before `to`, so the remedy is a LATER `--from`, which the reader's own message calls `--since`.
 * @param window.to The list is newest-update first and the limit counts every pull request updated since `from`, not only those merged before `to`, so the remedy is a LATER `--from`, which the reader's own message calls `--since`.
 * The import is at the call, not at load, because `trace` and the modules it loads import this one back, and a static import would make a cycle.
 * @param [ghJson] one `gh api` call, parsed; injected so a test reads no GitHub
 */
export async function readMergedPulls(repo: string, window: { from: number; to: number; }, ghJson: (args: string[]) => any = (args) => rows().readRestJson({ args, run: gh })): Promise<PullRequest[]> {
  const { listMergedPulls } = await import("../trace/trace.ts");
  try {
    return listMergedPulls({ repo, window, gh: ghJson });
  } catch (cause) {
    throw cause instanceof Error ? new Error(cause.message.replace("narrow --since", "start --from later"), { cause }) : cause;
  }
}

type MeasureInput = {
  window: { from: number; to: number; }; pulls: PullRequest[]; transcripts: Transcript[]; ledger: LedgerEntry[]; instances: Instance[];
  claimedAt: Map<RowRef, number | null>; rowRepo: string; trackers?: TrackerRef[]; unreadClaims?: UnreadClaims[]; codexRollouts?: number; unreadInstances?: number;
};

/**
 * @param input
 * `trackers` (#4080) are every declared tracker; without it the one tracker at `rowRepo` is read, as before. `unreadClaims` are the trackers whose claim records could not be read.
 * `unreadInstances` is the count of `spare-cycles` lines `readInstances` skipped (agent-org#1122), named in the reading.
 * @param input.window the object with `from`, `to`
 * @param input.window.from the number
 * @param input.window.to the number
 * @param input.pulls the list of PullRequest
 * @param input.transcripts the list of Transcript
 * @param input.ledger the list of LedgerEntry
 * @param input.instances the list of Instance
 * @param input.claimedAt the Map
 * @param input.rowRepo without it the one tracker at `rowRepo` is read, as before.
 * @param input.trackers `trackers` (#4080) are every declared tracker
 * @param input.unreadClaims `unreadClaims` are the trackers whose claim records could not be read.
 * @param input.codexRollouts the number
 * @param input.unreadInstances `unreadInstances` is the count of `spare-cycles` lines `readInstances` skipped (agent-org#1122), named in the reading.
 */
export function measure(input: MeasureInput) {
  const { window, pulls, transcripts, ledger, claimedAt, rowRepo } = input;
  const trackers = input.trackers ?? [{ key: "", repo: rowRepo }];
  const instances = keyInstanceRows(input.instances, trackers);
  const rows = mergedTrackerRows(pulls, window, trackers);
  const bySession = wakesBySession(transcripts, ledger);
  const readings = emptyReadingsOf({ rows, instances, bySession, transcripts });
  const remainder = placeWakes({ window, bySession, instances, claimedAt, rows, pulls, rowRepo, trackers, readings });
  return report({ window, readings: [...readings.values()], remainder, transcripts, bySession, codexRollouts: input.codexRollouts ?? null, unreadClaims: input.unreadClaims ?? [], unreadInstances: input.unreadInstances ?? 0 });
}

/**
 * The org records a row of a keyed tracker's worker as the BARE number (`worker-agent-org-804` has `rows: [804]`), because the instance's name already says which
 * tracker it works in. A bare number reads as the project's own tracker's row, so the join to `agent-org#804` found no claimant and 83 of 176 rows read UNMEASURED
 * (agent-org#804). A `worker-<key>-<n>` instance of a declared key therefore has its bare numbers keyed; an already keyed ref is left as it is.
 * @param instances the instances, as the org records them
 * @param trackers the declared trackers
 */
export function keyInstanceRows(instances: Instance[], trackers: TrackerRef[]): Instance[] {
  const keys = trackers.map((tracker) => tracker.key).filter((key) => key !== "");
  return instances.map((instance) => {
    const key = keys.find((candidate) => new RegExp(`^worker-${candidate}-[0-9]+$`).test(instance.session));
    if (key === undefined) return instance;
    return { ...instance, rows: instance.rows.map((row) => (typeof row === "number" ? rowName(key, row) : row)) };
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  main().catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
}
