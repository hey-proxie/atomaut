#!/usr/bin/env node
// @ts-check
// eslint-disable-next-line clean-code-book/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// command: wakes:per-row -- how many model turns the org started for each merged row, and what they cost in bytes (a11ign/a11ign#3452, chairman 2026-10-04).
/**
 * Measure stays pure, so the test runs it on fixtures and never reads `~/.claude`. The only host reads are the code host's rows, through `rows()`.
 * Never `await` at top level here: `main` imports `trace`, which imports this module back, so the import waits on a module that waits on it and node exits 13 with nothing printed.
 */
import { readdirSync, readFileSync, realpathSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { sessionOf as sessionOfOrder } from "./token-audit.ts";
import { rows } from "./plugins/rows.ts";
import { reviewerTarget } from "./ticket-mode/outcomes/session-subject.ts";

/** `reviewerTarget` lives in a leaf of `ticket-mode/outcomes/` (ADR 0019 step 3), so ticket mode's Codex reader names a reviewer's session without this module; it stays importable from here. */
export { reviewerTarget };

export const DEFINITIONS = [
  "WAKE: a delivery that starts a model turn in a session -- a transcript `user` record wrapped in `<pasted_content`. /compact, /clear, local-command echoes, the continuation summary and tool results are not wakes.",
  "SOURCE: the transcript. The wake ledger only labels a wake with its cause; a line seen in both is one wake.",
  "WHICH SESSIONS: Claude sessions. Codex reviewer rollouts carry no org session name and are their own line.",
  "ATTRIBUTION: worker-<n> by claim, until its instance ended (a wake after the merge still counts for the row, and is counted as after-merge); reviewer-<n> inside its pull request's open-to-merge window.",
  "REMAINDER: every wake delivered in the window that belongs to no merged row, with its session and reason. The standing leads are probably a large share, and silence about them would flatter the number.",
  "UNMEASURED: a row whose claimant's transcript is unreadable or absent. Never counted as zero wakes, and left out of the mean and median.",
  "STALE AT TYPING: a `blocker-cleared` or `claim-stalled` wake typed after a pull request closing the row had already opened.",
  "NO MEASURABLE CHANGE: a before/after difference inside the day-to-day spread of the before window (max - min of the daily means).",
];

/** A wake is a transcript user record whose text starts with this (leading whitespace is part of the real shape). */
const WAKE_WRAPPER = /^\s*<pasted_content/;
/** The ledger stamps a wake when `wake` TYPES it; the transcript stamps it when the harness DELIVERS it (34s later after a `/compact` in the measured case). */
const LEDGER_LEAD_MS = 10 * 60 * 1000;
const LEDGER_SKEW_MS = 2000;
/** Causes whose text says "pick this row up" or "you are idle with no wait": both are false once a pull request for the row is open. */
const STALE_WHEN_PR_OPEN = new Set(["blocker-cleared", "claim-stalled"]);
const MS_PER_DAY = 24 * 60 * 60 * 1000;
const MIDPOINT_DIVISOR = 2;
const DECIMALS = 2;
const GH_TIMEOUT_MS = 120 * 1000;
const SEARCH_PAGE = 100;
/** a reading with more than this share of its merged rows UNMEASURED prints PARTIAL beside the mean */
const PARTIAL_SHARE = 0.1;
const PERCENT = 100;
const CLAIM_MARKER = "<!-- row-claim: claim record -->";

export type Wake = { at: number, bytes: number, session: string | null };
export type Transcript = { ok: true, file: string, session: string | null, wakes: Wake[], compactions: number } | { ok: false, file: string, session: string | null, reason: string };
export type LedgerEntry = { at: number, key: string, session: string, cause: string };
export type PullRequest = { repo: string, number: number, createdAt: string, mergedAt: string, body: string };
/** a declared tracker (#4080): the key is `""` for the project's own, `agent-org` for the second */
export type TrackerRef = { key: string, repo: string };
/**
 * a row of the project's own tracker is its bare number (every record written so far); a row of a keyed tracker is `key#n`
 */
export type RowRef = number | string;
export type Instance = { session: string, rows: RowRef[], spawnedAt: number | null, endedAt: number | null };

/**
 * The rows a pull request body closes. `Closes: none -- ...` closes nothing, and a reference to another repository's issue is not a row.
 * @param body the string
 * @param rowRepo the repository rows live in (the project's own tracker): a bare `#n` is one of ITS rows
 */
export function rowsClosedBy(body: string, rowRepo: string): number[] {
  const rows = new Set<number>();
  for (const ref of closingReferences(body)) if (!ref.repo || ref.repo === rowRepo) rows.add(ref.number);
  return [...rows];
}

/**
 * Every `#n` or `owner/repo#n` a body's `Closes` lines name, `repo` absent for a bare one. `Closes: none -- ...` closes nothing.
 * @param body the pull request body
 */
function closingReferences(body: string): { repo: string | undefined; number: number; }[] {
  const found: { repo: string | undefined; number: number; }[] = [];
  for (const line of body.split("\n")) {
    const closing = /^\s*closes\b:?\s*(.*)$/i.exec(line);
    if (!closing || /^none\b/i.test(closing[1])) continue;
    for (const ref of closing[1].matchAll(/(?:([\w.-]+\/[\w.-]+))?#(\d+)/g)) found.push({ repo: ref[1], number: Number(ref[2]) });
  }
  return found;
}

/**
 * How a row is written wherever two trackers' rows share one table: `#7`, and `agent-org#7` beside it.
 * @param key the tracker's key, empty for the project's own
 * @param row the row's number
 */
export const rowName = (key: string, row: number) => `${key}#${row}`;

/**
 * @param key the tracker's key, empty for the project's own
 * @param row the row's number
 */
const rowRef = (key: string, row: number): RowRef => (key === "" ? row : rowName(key, row));

const refOf = (entry: { key?: string; row: number; }) => rowRef(entry.key ?? "", entry.row);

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
  for (const pull of pulls) {
    const mergedAt = Date.parse(pull.mergedAt);
    const openedAt = Date.parse(pull.createdAt);
    for (const { key, row } of rowsClosedInTrackers(pull.body, trackers)) {
      const ref = rowRef(key, row);
      const known = rows.get(ref);
      const keyed = key === "" ? {} : { key };
      rows.set(ref, known ? laterMerge(known, { repo: pull.repo, number: pull.number, openedAt, mergedAt }) : { row, ...keyed, repo: pull.repo, pulls: [pull.number], firstOpenedAt: openedAt, lastOpenedAt: openedAt, mergedAt });
    }
  }
  return [...rows.values()].filter((entry) => entry.mergedAt >= window.from && entry.mergedAt < window.to);
}

/**
 * The rows a pull request body closes in ANY declared tracker (#4080), each as `{ key, row }`. A bare `#n` is the project's own tracker's row (the empty key), as
 * `pr-open` reads it; `owner/repo#n` is the row of the tracker declared at that repository, and an `owner/repo` that is no declared tracker is not a row.
 * @param body the pull request body
 * @param trackers the declared trackers
 */
export function rowsClosedInTrackers(body: string, trackers: TrackerRef[]): { key: string; row: number; }[] {
  const own = trackers.find((tracker) => tracker.key === "");
  const rows: Map<RowRef, { key: string; row: number; }> = new Map();
  for (const ref of closingReferences(body)) {
    const tracker = ref.repo ? trackers.find((candidate) => candidate.repo === ref.repo) : own;
    if (tracker) rows.set(rowRef(tracker.key, ref.number), { key: tracker.key, row: ref.number });
  }
  return [...rows.values()];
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

export type MergedRow = { row: number, key?: string, repo: string, firstOpenedAt: number, lastOpenedAt: number, mergedAt: number, pulls: number[] };
export type SessionWake = Wake & { cause: string, typedAt: number, session: string };
/**
 * a declared tracker whose claim records could not be read, and why: its rows fall back to "from the instance's start"
 */
export type UnreadClaims = { tracker: string, reason: string };
export type RowReading = { row: number, key?: string, repo: string, measured: boolean, unmeasured?: string, wakes: number, workerWakes: number, reviewerWakes: number, afterOpened: number, afterMerged: number, stale: number, bytes: number, causes: Record<string, number>, mergedAt: number };

/**
 * The difference in wakes per row, called a change only when it is bigger than the day-to-day spread of the before window.
 * @param before the reading before the change
 * @param before.wakesPerRow the wakes per row, with its mean and median
 * @param before.wakesPerRow.mean the mean wakes per row, or null when unmeasured
 * @param before.bytesPerWake the bytes per wake, or null when there were none
 * @param before.daily the mean wakes per row for each day
 * @param after the reading after the change
 * @param after.wakesPerRow the wakes per row, with its mean
 * @param after.wakesPerRow.mean the mean wakes per row, or null when unmeasured
 * @param after.bytesPerWake the bytes per wake, or null when there were none
 */
export function compareReadings(before: { wakesPerRow: { mean: number | null; }; bytesPerWake: number | null; daily: { mean: number; }[]; }, after: { wakesPerRow: { mean: number | null; }; bytesPerWake: number | null; }) {
  const spreadValues = before.daily.map((day) => day.mean);
  const spread = spreadValues.length < 2 ? null : Math.max(...spreadValues) - Math.min(...spreadValues);
  if (before.wakesPerRow.mean === null || after.wakesPerRow.mean === null) return { verdict: "unmeasured", wakesDelta: null, bytesDelta: null, spread };
  const wakesDelta = after.wakesPerRow.mean - before.wakesPerRow.mean;
  const bytesDelta = before.bytesPerWake === null || after.bytesPerWake === null ? null : after.bytesPerWake - before.bytesPerWake;
  if (spread === null) return { verdict: "no spread to read it against (fewer than two days)", wakesDelta, bytesDelta, spread };
  return { verdict: Math.abs(wakesDelta) <= spread ? "no measurable change" : wakesDelta < 0 ? "improved" : "worse", wakesDelta, bytesDelta, spread };
}

const fixed = (value: number | null) => (value === null ? "n/a" : value.toFixed(DECIMALS));

/**
 * The repositories to read and the trackers rows live in come from the project's declaration: this tool names no project. What reads the host's
 * declarations is imported here, so that importing this file for its parsers reads none.
 */
async function main() {
  const { window, repos: flagged, json } = parseArgs(process.argv.slice(2));
  const { homeProjectDeclaration } = await import("./project-config.ts");
  const { stateEntryPath } = await import("./host-config.ts");
  const declaration = homeProjectDeclaration();
  const trackers = declaration.tracker.map(({ key, repo }) => ({ key, repo }));
  const rowRepo = (trackers.find((tracker) => tracker.key === "") as TrackerRef).repo;
  const repos = flagged ?? declaration.code.map((code) => code.repo);
  const cache = stateEntryPath("");
  const pulls = (await Promise.all(repos.map((repo) => readMergedPulls(repo, window)))).flat();
  const { claimedAt, unreadClaims } = readClaims(mergedTrackerRows(pulls, window, trackers), trackers);
  const { instances, skipped } = readInstances(cache);
  const reading = measure({
    window, pulls, claimedAt, rowRepo, trackers, unreadClaims,
    transcripts: readTranscripts(join(homedir(), ".claude", "projects"), window.from),
    ledger: parseLedger(readFileSync(join(cache, "wake-ledger"), "utf8")),
    instances, unreadInstances: skipped,
    codexRollouts: countCodexRollouts(join(homedir(), ".codex", "sessions"), window),
  });
  console.log(json ? JSON.stringify(reading, null, 2) : renderReading(reading));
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
    let ended;
    try {
      ended = JSON.parse(line);
    } catch {
      skipped += 1;
      continue;
    }
    const rows = ended.rows ?? (ended.row ? [ended.row] : []);
    instances.push({ session: ended.role, rows, spawnedAt: null, endedAt: ended.at });
  }
  const live = JSON.parse(readFileSync(join(cache, "spare-instances.json"), "utf8"));
  for (const [session, instance] of Object.entries((live as Record<string, { spawnedAt: number, rows: RowRef[] }>))) {
    instances.push({ session, rows: instance.rows, spawnedAt: instance.spawnedAt, endedAt: null });
  }
  return { instances, skipped };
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

/** @param file @returns {Transcript} */
function readOneTranscript(file: string): Transcript {
  try {
    return parseTranscript(readFileSync(file, "utf8"), file);
  } catch (cause) {
    return { ok: false, file, session: null, reason: `could not be read (${(cause as Error).message})` };
  }
}

/**
 * Parse one transcript. ANY line that is not JSON makes the whole file unreadable: a wake count read off half a file is a lower bound wearing a count's clothes.
 * @param text the transcript's text
 * @param file the transcript's path
 */
export function parseTranscript(text: string, file: string): Transcript {
  const wakes: Wake[] = [];
  let compactions = 0;
  const lines = text.split("\n");
  for (const [index, line] of lines.entries()) {
    if (!line.trim()) continue;
    let record;
    try {
      record = JSON.parse(line);
    } catch (cause) {
      return { ok: false, file, session: sessionOfOrder(text), reason: `line ${index + 1} is not JSON (${(cause as Error).message})` };
    }
    if (record?.isCompactSummary === true) compactions += 1;
    if (!isWake(record)) continue;
    const at = Date.parse(record.timestamp);
    if (Number.isNaN(at)) return { ok: false, file, session: sessionOfOrder(text), reason: `a wake at line ${index + 1} has no readable timestamp` };
    wakes.push({ at, bytes: Buffer.byteLength(record.message.content), session: sessionOfOrder(record.message.content) });
  }
  const session = wakes.map((wake) => wake.session).find(Boolean) ?? null;
  return { ok: true, file, session, wakes, compactions };
}

/**
 * @param record one parsed transcript line
 */
export function isWake(record: any): boolean {
  const content = record?.message?.content;
  return record?.type === "user" && !record.isCompactSummary && !record.isMeta && typeof content === "string" && WAKE_WRAPPER.test(content);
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
  for (const entry of rows) {
    const tracker = trackers.find((candidate) => candidate.key === (entry.key ?? ""));
    if (!tracker) continue;
    try {
      claimedAt.set(refOf(entry), read(entry.row, tracker.repo));
    } catch (cause) {
      claimedAt.set(refOf(entry), null);
      const name = tracker.key === "" ? tracker.repo : `${tracker.key} (${tracker.repo})`;
      rememberUnread(unread, name, cause);
    }
  }
  return { claimedAt, unreadClaims: [...unread.values()] };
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
  const { listMergedPulls } = await import("./trace/trace.ts");
  try {
    return listMergedPulls({ repo, window, gh: ghJson });
  } catch (cause) {
    throw cause instanceof Error ? new Error(cause.message.replace("narrow --since", "start --from later"), { cause }) : cause;
  }
}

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
export function measure(input: {
        window: { from: number; to: number; }; pulls: PullRequest[]; transcripts: Transcript[]; ledger: LedgerEntry[]; instances: Instance[];
        claimedAt: Map<RowRef, number | null>; rowRepo: string; trackers?: TrackerRef[]; unreadClaims?: UnreadClaims[]; codexRollouts?: number; unreadInstances?: number;
    }) {
  const { window, pulls, transcripts, ledger, claimedAt, rowRepo } = input;
  const trackers = input.trackers ?? [{ key: "", repo: rowRepo }];
  const instances = keyInstanceRows(input.instances, trackers);
  const rows = mergedTrackerRows(pulls, window, trackers);
  const bySession = wakesBySession(transcripts, ledger);
  const claimants = new Map(rows.map((row) => [refOf(row), instances.filter((instance) => instance.rows.includes(refOf(row)))]));
  const readings = new Map(rows.map((row) => [refOf(row), emptyReading(row, claimants.get(refOf(row)) ?? [], bySession, transcripts)]));
  const remainder: { wake: SessionWake; reason: string; }[] = [];
  for (const [session, wakes] of bySession.wakes) {
    wakes.forEach((wake) => {
      const placed = place(wake, { session, instances, claimedAt, rows, pulls, rowRepo, trackers });
      const reading = "row" in placed ? readings.get(placed.row) : undefined;
      if (reading && "row" in placed) readings.set(placed.row, withWake(reading, wake, rows.find((row) => refOf(row) === placed.row), placed.as));
      else if (wake.at >= window.from && wake.at < window.to) remainder.push({ wake, reason: "reason" in placed ? placed.reason : "on-a-row-not-merged-in-the-window" });
    });
  }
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

/**
 * A ledger line typed long before any wake this reading can see is old news, not a wake that went missing.
 * @param transcripts the Claude transcripts read
 * @param ledger the wake ledger's entries
 */
function wakesBySession(transcripts: Transcript[], ledger: LedgerEntry[]) {
  const earliest = Math.min(...transcripts.flatMap((transcript) => (transcript.ok ? transcript.wakes.map((wake) => wake.at) : [])));
  const raw: Map<string, Wake[]> = new Map();
  for (const transcript of transcripts) {
    if (!transcript.ok || !transcript.session) continue;
    raw.set(transcript.session, [...(raw.get(transcript.session) ?? []), ...transcript.wakes]);
  }
  const wakes: Map<string, SessionWake[]> = new Map();
  let ledgerOnly = 0;
  for (const [session, list] of raw) {
    const matched = matchLedger(list, ledger.filter((entry) => entry.session === session && entry.at >= earliest - LEDGER_LEAD_MS));
    ledgerOnly += matched.unmatched.length;
    wakes.set(session, matched.wakes.map((wake) => ({ ...wake, session })));
  }
  return { wakes, ledgerOnly };
}

/**
 * Pair each wake of ONE session with the nearest unused ledger line typed at or before it. A paired line is the same wake, so it is consumed and never counted
 * again; a line left over is reported by the caller as ledger-only (emitted, not seen delivered).
 * @param wakes the wakes of one session
 * @param entries the ledger lines of that session
 */
export function matchLedger(wakes: Wake[], entries: LedgerEntry[]): { wakes: (Wake & { cause: string; typedAt: number; })[]; unmatched: LedgerEntry[]; } {
  const free = [...entries].sort((a, b) => a.at - b.at);
  const labelled = [...wakes].sort((a, b) => a.at - b.at).map((wake) => {
    const found = free.findLastIndex((entry) => entry.at <= wake.at + LEDGER_SKEW_MS && entry.at >= wake.at - LEDGER_LEAD_MS);
    if (found < 0) return { ...wake, cause: "unknown", typedAt: wake.at };
    const [entry] = free.splice(found, 1);
    return { ...wake, cause: entry.cause, typedAt: entry.at };
  });
  return { wakes: labelled, unmatched: free };
}

/**
 * @param wake the wake to place
 * @param context what the wake is placed among
 * @param context.session the session that delivered the wake
 * @param context.instances every instance of the org's records
 * @param context.claimedAt the claim time of each row
 * @param context.rows the merged rows
 * @param context.pulls the merged pull requests
 * @param context.rowRepo the repository rows live in
 * @param context.trackers the declared trackers
 */
function place(wake: SessionWake, context: { session: string; instances: Instance[]; claimedAt: Map<RowRef, number | null>; rows: MergedRow[]; pulls: PullRequest[]; rowRepo: string; trackers: TrackerRef[]; }): { row: RowRef; as: "worker" | "reviewer"; } | { reason: string; } {
  const target = reviewerTarget(context.session, context.rowRepo);
  if (target) return placeReviewer(wake, target, context);
  const mine = context.instances.filter((instance) => instance.session === context.session);
  if (mine.length === 0) return { reason: `standing:${context.session}` };
  const chosen = workerRowFor(wake, mine, context.claimedAt);
  if ("reason" in chosen) return chosen;
  return context.rows.some((row) => refOf(row) === chosen.row) ? { row: chosen.row, as: "worker" } : { reason: "on-a-row-not-merged-in-the-window" };
}

/**
 * The row a worker wake belongs to: the latest-claimed row at or before it, among the rows of an instance that had not yet ended. A wake delivered after the row merged still belongs to the row, because it is exactly the wake that carried no news.
 * @param wake the wake value
 * @param instances every instance of this session
 * @param claimedAt row -> claim time, null when unread
 * @returns
 */
export function workerRowFor(wake: Wake, instances: Instance[], claimedAt: Map<RowRef, number | null>): { row: RowRef; } | { reason: string; } {
  const live = instances.filter((instance) => instance.endedAt === null || wake.at < instance.endedAt);
  if (live.length === 0) return { reason: "after-instance-ended" };
  const candidates = live.flatMap((instance) => instance.rows.map((row) => ({ row, start: claimedAt.get(row) ?? instance.spawnedAt ?? -Infinity })));
  const started = candidates.filter((candidate) => candidate.start <= wake.at).sort((a, b) => b.start - a.start);
  return started.length > 0 ? { row: started[0].row } : { reason: "before-any-claim" };
}

function placeReviewer(wake: SessionWake, target: { repo: string; number: number; }, context: { rows: MergedRow[]; pulls: PullRequest[]; trackers: TrackerRef[]; }) {
  const pull = context.pulls.find((candidate) => candidate.repo === target.repo && candidate.number === target.number);
  if (!pull) return { reason: "reviewer-of-a-pull-request-that-did-not-merge" };
  const closing = rowsClosedInTrackers(pull.body, context.trackers).find((row) => context.rows.some((merged) => refOf(merged) === rowRef(row.key, row.row)));
  if (closing === undefined) return { reason: "reviewer-of-a-pull-request-closing-no-merged-row" };
  const inside = wake.at >= Date.parse(pull.createdAt) && wake.at <= Date.parse(pull.mergedAt);
  return inside ? { row: rowRef(closing.key, closing.row), as: ("reviewer" as const) } : { reason: "reviewer-outside-its-pull-request-window" };
}

/**
 * @param row the merged row
 * @param claimants the instances that claimed it
 * @param bySession the wakes of each session
 * @param bySession.wakes the wakes, by session
 * @param transcripts the transcripts read
 */
function emptyReading(row: MergedRow, claimants: Instance[], bySession: { wakes: Map<string, SessionWake[]>; }, transcripts: Transcript[]): RowReading {
  const base = { row: row.row, ...(row.key ? { key: row.key } : {}), repo: row.repo, mergedAt: row.mergedAt, wakes: 0, workerWakes: 0, reviewerWakes: 0, afterOpened: 0, afterMerged: 0, stale: 0, bytes: 0, causes: {} };
  if (claimants.length === 0) return { ...base, measured: false, unmeasured: "no claimant recorded for the row" };
  for (const { session } of claimants) {
    const own = transcripts.filter((transcript) => transcript.session === session);
    if (own.some((transcript) => !transcript.ok)) return { ...base, measured: false, unmeasured: `${session}: a transcript is unreadable` };
    if (!bySession.wakes.has(session)) return { ...base, measured: false, unmeasured: `${session}: no transcript found` };
  }
  return { ...base, measured: true };
}

/**
 * `reading` with `wake` counted in it, as the `as` session's wake on `row`; `reading` itself when the row is unknown or the reading unmeasured. PURE.
 */
function withWake(reading: RowReading, wake: SessionWake, row: MergedRow | undefined, as: "worker" | "reviewer"): RowReading {
  if (!row || !reading.measured) return reading;
  const isStale = STALE_WHEN_PR_OPEN.has(wake.cause) && wake.typedAt > row.firstOpenedAt;
  return { ...reading, wakes: reading.wakes + 1, bytes: reading.bytes + wake.bytes,
    workerWakes: reading.workerWakes + Number(as === "worker"), reviewerWakes: reading.reviewerWakes + Number(as === "reviewer"),
    afterOpened: reading.afterOpened + Number(wake.at > row.lastOpenedAt), afterMerged: reading.afterMerged + Number(wake.at > row.mergedAt),
    stale: reading.stale + Number(isStale), causes: { ...reading.causes, [wake.cause]: (reading.causes[wake.cause] ?? 0) + 1 } };
}

/**
 * Present only when a claim record or a spare-cycles line could not be read, so a reading in which everything was read is the one it always was.
 * The share of merged rows the mean is silent about: above PARTIAL_SHARE the mean is a mean of part of the population and must say so.
 * @param input the readings and the reads behind them
 * @param input.window the window, by merge time
 * @param input.window.from the window's start, in milliseconds
 * @param input.window.to the window's end, in milliseconds
 * @param input.readings the reading of each merged row
 * @param input.remainder the wakes that belong to no merged row
 * @param input.transcripts the transcripts read
 * @param input.bySession the ledger-only count
 * @param input.bySession.ledgerOnly the ledger lines with no transcript wake
 * @param input.codexRollouts the Codex reviewer rollouts, or null when not read
 * @param input.unreadClaims the trackers whose claim records could not be read
 * @param input.unreadInstances the spare-cycles lines skipped
 */
function report(input: {
        window: { from: number; to: number; }; readings: RowReading[]; remainder: { wake: SessionWake; reason: string; }[]; transcripts: Transcript[];
        bySession: { ledgerOnly: number; }; codexRollouts: number | null; unreadClaims: UnreadClaims[]; unreadInstances: number;
    }) {
  const measured = input.readings.filter((reading) => reading.measured);
  const wakes = measured.map((reading) => reading.wakes);
  const totalWakes = wakes.reduce((sum, value) => sum + value, 0);
  const totalBytes = measured.reduce((sum, reading) => sum + reading.bytes, 0);
  return {
    window: input.window,
    rows: input.readings.sort((a, b) => a.row - b.row || (a.key ?? "").localeCompare(b.key ?? "")),
    mergedRows: input.readings.length,
    measuredRows: measured.length,
    unmeasuredShare: input.readings.length === 0 ? 0 : (input.readings.length - measured.length) / input.readings.length,
    partial: input.readings.length > 0 && (input.readings.length - measured.length) / input.readings.length > PARTIAL_SHARE,
    unmeasured: input.readings.filter((reading) => !reading.measured).map((reading) => ({ row: reading.row, ...(reading.key ? { key: reading.key } : {}), reason: reading.unmeasured })),
    attributedWakes: totalWakes,
    wakesPerRow: { mean: mean(wakes), median: median(wakes) },
    afterOpened: measured.reduce((sum, reading) => sum + reading.afterOpened, 0),
    afterMerged: measured.reduce((sum, reading) => sum + reading.afterMerged, 0),
    stale: measured.reduce((sum, reading) => sum + reading.stale, 0),
    bytesPerWake: totalWakes === 0 ? null : totalBytes / totalWakes,
    daily: dailyMeans(measured),
    byCause: tally(measured.flatMap((reading) => Object.entries(reading.causes).flatMap(([cause, count]) => Array(count).fill(cause)))),
    remainder: {
      total: input.remainder.length,
      bySession: tally(input.remainder.map((entry) => entry.wake.session)),
      byReason: tally(input.remainder.map((entry) => entry.reason)),
    },
    ledgerOnly: input.bySession.ledgerOnly,
    unreadableTranscripts: input.transcripts.filter((transcript) => !transcript.ok).map((transcript) => ({ file: transcript.file, session: transcript.session, reason: transcript.ok ? "" : transcript.reason })),
    compactions: input.transcripts.reduce((sum, transcript) => sum + (transcript.ok ? transcript.compactions : 0), 0),
    codexRollouts: input.codexRollouts,
    ...(input.unreadClaims.length > 0 ? { unreadClaims: input.unreadClaims } : {}),
    ...(input.unreadInstances > 0 ? { unreadInstances: input.unreadInstances } : {}),
  };
}

export function median(values: number[]) {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / MIDPOINT_DIVISOR);
  return sorted.length % MIDPOINT_DIVISOR ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / MIDPOINT_DIVISOR;
}

function tally(items: string[]) {
  const counts: Record<string, number> = {};
  for (const item of items) counts[item] = (counts[item] ?? 0) + 1;
  return counts;
}

export function mean(values: number[]) {
  return values.length === 0 ? null : values.reduce((sum, value) => sum + value, 0) / values.length;
}

/**
 * Mean wakes per row for each UTC day by merge time: the day-to-day spread a before/after difference is read against.
 * @param measured the readings of the measured rows
 */
export function dailyMeans(measured: RowReading[]): { day: string; rows: number; mean: number; }[] {
  const days: Map<string, number[]> = new Map();
  for (const reading of measured) {
    const day = new Date(Math.floor(reading.mergedAt / MS_PER_DAY) * MS_PER_DAY).toISOString().slice(0, "YYYY-MM-DD".length);
    days.set(day, [...(days.get(day) ?? []), reading.wakes]);
  }
  return [...days].sort(([a], [b]) => a.localeCompare(b)).map(([day, values]) => ({ day, rows: values.length, mean: (mean(values) as number) }));
}

export function renderReading(reading: ReturnType<typeof measure>) {
  const iso = (ms: number) => new Date(ms).toISOString();
  const lines = [
    "DEFINITIONS", ...DEFINITIONS.map((line) => `- ${line}`), "",
    `window by merge time: ${iso(reading.window.from)} .. ${iso(reading.window.to)}`,
    `merged rows: ${reading.mergedRows} (measured ${reading.measuredRows} of ${reading.mergedRows}, UNMEASURED ${reading.unmeasured.length} = ${Math.round(reading.unmeasuredShare * PERCENT)}%)`,
    `wakes attributed: ${reading.attributedWakes}; wakes per merged row: mean ${fixed(reading.wakesPerRow.mean)}${reading.partial ? ` PARTIAL (measured ${reading.measuredRows} of ${reading.mergedRows} rows: not the org's mean)` : ""}, median ${fixed(reading.wakesPerRow.median)}`,
    `wakes after the row's last pull request opened: ${reading.afterOpened}; after it merged: ${reading.afterMerged}; stale at typing: ${reading.stale}`,
    `bytes per wake: ${fixed(reading.bytesPerWake)}; compactions seen: ${reading.compactions}`,
    `daily mean wakes per row: ${reading.daily.map((day) => `${day.day}=${fixed(day.mean)} (n=${day.rows})`).join(", ") || "none"}`,
    `causes: ${JSON.stringify(reading.byCause)}`,
    `REMAINDER (no merged row): ${reading.remainder.total} wakes; by session ${JSON.stringify(reading.remainder.bySession)}; by reason ${JSON.stringify(reading.remainder.byReason)}`,
    `ledger lines with no transcript wake: ${reading.ledgerOnly}; Codex reviewer rollouts (own line, not folded in): ${reading.codexRollouts ?? "not read"}`,
  ];
  for (const entry of reading.unmeasured) lines.push(`UNMEASURED row ${rowName(entry.key ?? "", entry.row)}: ${entry.reason}`);
  for (const entry of reading.unreadClaims ?? []) lines.push(`UNREAD claim records of tracker ${entry.tracker}: ${entry.reason}`);
  if (reading.unreadInstances) lines.push(`UNREADABLE spare-cycles lines: ${reading.unreadInstances} skipped, not read as instances`);
  for (const entry of reading.unreadableTranscripts) lines.push(`UNREADABLE transcript ${entry.file} (${entry.session ?? "session unknown"}): ${entry.reason}`);
  return lines.join("\n");
}

/**
 * `ts<TAB>key[<TAB>session...]`. `RESET` and `ESCALATED` lines are bookkeeping about an earlier line, not a delivery. A key under the `engineers` group names its
 * session in the third field (the first order of a row).
 * @param text the ledger's text, one line per entry
 */
export function parseLedger(text: string): LedgerEntry[] {
  const entries: LedgerEntry[] = [];
  for (const line of text.split("\n")) {
    const [stamp, key, third] = line.split("\t");
    const at = Number(stamp);
    const isUnusableKey = !key || key === "RESET" || key === "ESCALATED" || !Number.isFinite(at);
    if (isUnusableKey) continue;
    const [group, cause = ""] = key.split("/");
    const session = group === "engineers" ? third : group;
    if (session) entries.push({ at, key, session, cause });
  }
  return entries;
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  main().catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
}
