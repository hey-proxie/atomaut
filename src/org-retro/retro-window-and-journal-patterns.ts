import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { accountLimitLogPath } from "../accounts/account-limit.ts";
import { attempt } from "../lib/attempt.ts";
import { claudeTurns, codexTurns, transcriptFiles } from "../accounts/token-audit.ts";
import { parseFailureLedger } from "../failures/failure-ledger.ts";
import { idleClaimedHours, idleClaimIncidents } from "../claims/idle-claim-incident.ts";
import type { ClaimedRow, HolderState, IdleClaim, IdleClaimIncident } from "../claims/idle-claim-incident.types.ts";
import { lastDeliveredTo, readDeclarations, WORKER_STATE_DIR } from "../agents/worker-state.ts";
import { IDLE_CLAIMANT_MS } from "../claims/idle-claimant.ts";
import type { Agent, IdlePr } from "../claims/idle-claimant.types.ts";
import { safetyCheckDenials } from "../failures/safety-check-denial-incident.ts";
import type { SafetyCheckDenialReading } from "../failures/safety-check-denial-incident.types.ts";
import { readJsonObject, STALL_STATE_FILE, type StallState } from "../claim-stall/stall-causes-and-claim-readings.ts";
import { newestPerName } from "../ci/newest-check-run.ts";
import { SESSION_PREFIX } from "../project/project-vocabulary.ts";
import { readDora } from "../readings/dora.ts";
import { homeProjectDeclaration } from "../project/project-config.ts";
import { type UnderspecifiedReading, underspecifiedReading, underspecifiedStops } from "../specs/spec-lint.ts";
import { commentsSince } from "../ticket-port/comments-since.ts";
import { readRowsByLabel } from "../ticket-port/rows-by-label.ts";
import { SHARED_FAILURE_LABEL } from "../ci/ci-failure-class.ts";
import { asListJson } from "../ticket-port/rows-since.ts";
import { freshRetroReads, ghJson, type RetroReads, runThrough, WINDOW_MS } from "./retro-read-seams.ts";
import { MERGED_ROW_OPEN_LOOKBACK_MS, readNamingPrs, readOpenRows, type TrackerRow } from "./merged-and-open-row-reads.ts";
export { WINDOW_MS, type ReadClass, RETRO_TALLY, ghJson, attemptDora, type RetroReads, type ClassBudget, freshRetroReads } from "./retro-read-seams.ts";
export { MERGED_READ_LIMIT, MERGED_LIMIT_HIT, readMerged, mergedPopulation, readMergedSince, MERGED_ROW_OPEN_LOOKBACK_MS, readMergedRowOpen, readInertOptions } from "./merged-and-open-row-reads.ts";

/** The cause this file feeds (`cause-declaration.ts` declares it), addressed to `ceo`. */
export const RETRO_CAUSE = "org-retrospective";

/** What an unreadable source prints. Never `0`: "could not read" and "none" are different states and never share a value. */
export const UNKNOWN = "unknown";



export const MS_PER_SECOND = 1000;
export const MS_PER_MINUTE = 60 * MS_PER_SECOND;
const MINUTES_PER_HOUR = 60;

/**
 * Minutes one tick stands for. The tick runs about every 2.1 minutes (`repeating-lines.ts` measured it), so 2 UNDERSTATES
 * idle time slightly: the figure is a floor, and a floor is the honest direction for "how long did the org sit idle".
 */
export const TICK_MINUTES = 2;

/** `journalctl`'s own `-o short-iso` line: `2026-10-01T23:14:05+01:00 host unit[pid]: message`. */
export const JOURNAL_LINE = /^(\d{4}-\d\d-\d\dT[\d:]+(?:[+-]\d\d:?\d\d|Z)) \S+ [^:]+: (.*)$/;
export const TICK_START = /^Starting a11ign-work-tick\.service/;
/** A ready row was offered and no engineer could take it: the org's idle capacity next to claimable work. */
export const IDLE_OFFER = /^(?:UNDELIVERED|DEFERRED) \S*\/?ready-row-unclaimed\//;
/** A claim the org took back from its holder. `merged` is the ordinary end of a row, every other reason is a claim that stopped. */
export const RELEASE = /^RELEASED #(\d+) \(([^,)]+), ([^)]+)\)/;

/** @param ms @returns {string} the UTC date, `YYYY-MM-DD` */
export function utcDate(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

/** @param minutes @returns {string} `1h30m`, or `45m` under an hour */
export function duration(minutes: number): string {
  const whole = Math.round(minutes);
  if (whole < MINUTES_PER_HOUR) return `${whole}m`;
  return `${Math.floor(whole / MINUTES_PER_HOUR)}h${String(whole % MINUTES_PER_HOUR).padStart(2, "0")}m`;
}

/**
 * Pull requests merged in the window and the median open-to-merge. `null` input is a refused read.
 * @param merged the merged pull requests read for the window, `null` when refused
 * @param window the window the count covers
 * @param window.since the window's start, in ms
 * @param window.until the window's end, in ms
 */
export function mergedStats(merged: { number: number; createdAt: string; mergedAt: string; }[] | null, { since, until }: { since: number; until: number; }): { count: number; medianMinutes: number | null; } | null {
  if (merged === null) return null;
  const inWindow = merged.filter((pr) => {
    const at = Date.parse(pr.mergedAt);
    return at >= since && at <= until;
  });
  const minutes = inWindow.map((pr) => (Date.parse(pr.mergedAt) - Date.parse(pr.createdAt)) / MS_PER_MINUTE);
  return { count: inWindow.length, medianMinutes: median(minutes) };
}

/** @param numbers @returns {number | null} `null` for none, never `0` */
export function median(numbers: number[]): number | null {
  if (numbers.length === 0) return null;
  const sorted = [...numbers].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}


/** A stretch in which the Claude allowance held Claude work, clipped to the window it was read for. */
export type PausedInterval = { from: number; to: number; };

/** The pause read for the window and the window before it: `null` when the log is unknown, and a share of 0 to 1 for each. */
export type PauseReading = { intervals: PausedInterval[]; current: number; previous: number; };

/**
 * `mergedRepositories` is the population PRs-merged counted (#3593); a reading without it counted the primary alone
 */
export type Reading = { date: string, numbers: Record<string, number | null>, mergedRepositories?: string[] };


/**
 * The refs of one kind a ledger text already holds; a ledger that is absent or does not parse holds none (`recordFailures` still skips a pair it can read).
 * @param ledger the failure ledger's text, `null` when it is absent
 * @param kind the class of ref to keep
 */
export function recordedRefs(ledger: string | null, kind: string): string[] {
  try { return parseFailureLedger(ledger ?? "").filter((entry) => entry.classKey === kind).map((entry) => entry.ref); } catch { return []; }
}

/** @param now @returns {ReturnType<typeof readDora>} every repository the project declares, through the real readers */
export const readDeclaredDora = (now: number): ReturnType<typeof readDora> => readDora({ repositories: homeProjectDeclaration().dora, now });

/** Rows at or past this many are a list that may have been cut short, so it is refused, never a count quietly too low (`LIST_LIMIT`'s reason). */
const CLOSED_SHARED_ROWS_LIMIT = 500;

/**
 * THE CLOSED SHARED-FAILURE ROWS, each with its comments, for the "not the same failure" count (agent-org#997). `null` when the read is refused, or when the rows
 * cannot be read whole (`readableClosedSharedRows`). A refusal is `unknown` in the report, not 0.
 * @returns
 */
export const readClosedSharedRows = (): any[] | null => {
  try {
    const raw = readRowsByLabel({ label: SHARED_FAILURE_LABEL, state: "CLOSED", repo: homeProjectDeclaration().repo,
      select: "number closedAt comments(first:100){totalCount nodes{body}}", run: runThrough(ghJson) });
    return readableClosedSharedRows(raw);
  } catch {
    return null;
  }
};

/**
 * The closed shared-failure rows as read, or `null` when they cannot be counted whole (agent-org#997). A row whose comments run past the first page has a closing
 * comment this read may not have seen, so the list is refused rather than counted as 0 for that row; so is a list at its ceiling.
 * @param raw the rows as `readRowsByLabel` returned them, comments still in their connection shape
 * @returns
 */
export function readableClosedSharedRows(raw: Record<string, unknown>[]): any[] | null {
  if (raw.length >= CLOSED_SHARED_ROWS_LIMIT) return null;
  const whole = raw.every((row) => {
    const comments = row.comments as { totalCount?: unknown; nodes?: unknown[]; } | null | undefined;
    return typeof comments?.totalCount === "number" && (comments.nodes?.length ?? 0) >= comments.totalCount;
  });
  return whole ? raw.map(asListJson) : null;
}


/** @param since @returns {any[] | null} `null` only when NO transcript root could be listed at all */
export function readTurns(since: number): any[] | null {
  const home = process.env.HOME ?? "";
  const claudeRoot = join(home, ".claude", "projects");
  const codexRoot = join(home, ".codex", "sessions");
  if (!attempt(() => readdirSync(claudeRoot)).ok) return null;
  return [...claudeTurnsSince(claudeRoot, since), ...codexTurnsSince(codexRoot, since)];
}

function claudeTurnsSince(root: string, since: number) {
  const turns = [];
  for (const file of recentTranscripts(root, since)) {
    try {
      turns.push(...claudeTurns(readFileSync(file, "utf8")));
    } catch {
      // eslint-disable-next-line clean-code/ai-no-inline-comments -- an empty catch gives its reason (no-empty)
      // one unreadable transcript is skipped, the rest still count
    }
  }
  return turns;
}

function codexTurnsSince(root: string, since: number) {
  const turns = [];
  for (const file of recentTranscripts(root, since)) {
    try {
      turns.push(...codexTurns(readFileSync(file, "utf8"), "codex-reviewers"));
    } catch {
      // eslint-disable-next-line clean-code/ai-no-inline-comments -- an empty catch gives its reason (no-empty)
      // one unreadable transcript is skipped, the rest still count
    }
  }
  return turns;
}


/**
 * Transcripts untouched since before the window cannot hold a turn inside it, so their (large) text is never parsed.
 * @param root the directory the transcripts are under
 * @param since the window's start, in ms
 * @returns the transcript files that may hold a turn in the window
 */
function recentTranscripts(root: string, since: number): string[] {
  return transcriptFiles(root).filter((file) => {
    try { return statSync(file).mtimeMs >= since; } catch { return false; }
  });
}

/**
 * THE LIVE READ OF THE SAFETY-CHECK DENIALS (a11ign#4957): every Claude transcript touched since `since`, through the pure `safetyCheckDenials`. `null` only when the transcript root
 * could not be listed at all; a transcript that cannot be read or parsed is counted in `unreadable` and contributes nothing. Codex transcripts are not read: the denial is Claude Code's.
 * @param args the transcript root and the window's start
 * @param args.since the window's start, in ms
 * @param args.root the directory the Claude transcripts are under
 * @returns the denials read, `null` when the transcript root could not be listed
 */
export function readSafetyCheckDenials({ since, root = join(process.env.HOME ?? "", ".claude", "projects") }: { since: number; root?: string; }): SafetyCheckDenialReading | null {
  if (!attempt(() => readdirSync(root)).ok) return null;
  const reading: SafetyCheckDenialReading = { incidents: [], unreadable: 0 };
  for (const file of recentTranscripts(root, since)) {
    const found = attempt(() => safetyCheckDenials({ text: readFileSync(file, "utf8"), file, since }));
    if (!found.ok || found.value === null) reading.unreadable += 1; else reading.incidents.push(...found.value);
  }
  return reading;
}


/** @param unit @returns {string | null} */
export function readJournal(unit: string): string | null {
  try {
    return execFileSync("journalctl", ["--user", "-u", unit, "--since", "-24h", "--no-pager", "-o", "short-iso"],
      { encoding: "utf8", maxBuffer: 256 * 1024 * 1024, stdio: ["ignore", "pipe", "ignore"] });
  } catch {
    return null;
  }
}


const PR_RUNNING_STATUSES = ["IN_PROGRESS", "QUEUED", "PENDING"];

/**
 * THE LIVE READ OF THE IDLE-CLAIM INCIDENTS (#4642): `null` when the open-PR list or the herdr listing could not be read (`unknown` in the report, never 0).
 * THE CLAIMS ARE THE GATE'S MEMORY, so a holder with a declared row wait is not among them (the gate drops its memory the tick it reads a wait; at most one tick stale).
 * A PULL REQUEST IS ATTRIBUTED TO A HOLDER BY ITS `session:` LABEL, as the gate does, so a session holding two rows credits its pull request to both: a quiet row of that
 * session can be hidden, never invented. The pure decision is `idle-claim-incident.ts`'s.
 * @param args the inputs of the read
 * @param args.now the moment, in ms
 * @param args.stateDir the state directory holding the gate's stall memory
 * @param args.openPrs the open pull requests, `null` when refused
 * @param args.agents the herdr listing of agents, `null` when refused
 */
export function readIdleClaims({ now, stateDir, openPrs, agents }: { now: number; stateDir: string; openPrs: any[] | null; agents: Agent[] | null; }): IdleClaimIncident[] | null {
  if (openPrs === null || agents === null) return null;
  const memory = readJsonObject(join(stateDir, STALL_STATE_FILE)) as StallState;
  const prsOf = (session: string): IdlePr[] => openPrs
    .filter((pr) => (pr.labels ?? []).some((label: any) => (typeof label === "string" ? label : label?.name) === `${SESSION_PREFIX}${session}`))
    .map((pr) => ({ number: pr.number, labels: pr.labels, reviewDecision: pr.reviewDecision, checksPending: checksPendingOf(pr) }));
  const claims: IdleClaim[] = Object.entries(memory).map(([row, entry]) => ({ row: Number(row), session: entry.session, idleSince: idleSinceOf(entry), prs: prsOf(entry.session) }));
  return idleClaimIncidents({ claims, agents, now });
}

/**
 * WHEN A HOLDER'S IDLE RUN BEGAN, from what the gate remembers of it (`claim-stalls.json`, written every tick by `nextStallState`): an `idle-watch` entry carries `idleSince`; an
 * idle NUDGE carries only `nudgedAt`, sent when the run reached `IDLE_CLAIMANT_MS`, so the start is that long before it -- an ESTIMATE, and the short side (the run was at least that long).
 * Anything else (a stall nudge, a vacating row, no entry) is not an idle run, so `null`, which the detector reads as CANNOT TELL.
 * @param entry the gate's memory of one row
 */
function idleSinceOf(entry: StallState[string]): number | null {
  if (typeof entry.idleSince === "number") return entry.idleSince;
  return entry.idle === true && typeof entry.nudgedAt === "number" ? entry.nudgedAt - IDLE_CLAIMANT_MS : null;
}

/**
 * The gate's `checksPending` (`withChecksPending`): a check of the NEWEST run per name is still running. Restated, because this file is a leaf and `work-gate.ts` imports it.
 * @param pr the pull request, with its status checks
 * @param pr.statusCheckRollup the status checks of the pull request, each with its status
 */
function checksPendingOf(pr: { statusCheckRollup?: { status?: string }[] }): boolean {
  return newestPerName((pr.statusCheckRollup ?? []) as any).some((c: any) => PR_RUNNING_STATUSES.includes(String(c?.status ?? "").toUpperCase()));
}


export type IdleClaimedHours = ReturnType<typeof idleClaimedHours>;


/**
 * THE LIVE READ OF WORKER-HOURS IDLE ON A CLAIMED ROW (#4957): every declared tracker's open claimed rows (the `session:` label names the holder, the claim record dates the
 * claim), every declared code repository's open pull requests by `session:` label, and the worker declarations and wake ledger of `stateDir`. IT SHARES `readOpenRows` AND
 * `readNamingPrs` WITH THE ROWS-LEFT-OPEN READ and adds no `gh` call site (`gh-call-ratchet.test.ts`). `null` when ANY list or the declarations could not be read (`unknown`,
 * never 0). The pure decision is `idle-claim-incident.ts`'s `idleClaimedHours`. `read` is the seam (`ghJson` by default).
 * The pause is read here, so the claimed span is net of it; an unreadable log counts the span whole.
 * @param args the inputs of the read
 * @param args.now the moment, in ms
 * @param args.stateDir the state directory of the gate
 * @param args.declaration the project's declaration: its trackers and code repositories
 * @param args.read the seam: parsed JSON, `null` when refused
 * @param args.memory this tick's memory of the merged reads
 */

export function readIdleClaimedHours({ now, stateDir, declaration = homeProjectDeclaration(), read = ghJson, memory = freshRetroReads() }: { now: number; stateDir: string; declaration?: ReturnType<typeof homeProjectDeclaration>; read?: (args: string[]) => any[] | null; memory?: RetroReads; }): IdleClaimedHours | null {
  const rowLists = declaration.tracker.map(({ repo }) => readOpenRows({ repo, read }));
  const prLists = declaration.code.map(({ repo }) => readNamingPrs({ repo, since: now - MERGED_ROW_OPEN_LOOKBACK_MS, read, memory }));
  const declarations = readDeclarations(join(stateDir, WORKER_STATE_DIR));
  if (rowLists.includes(null) || prLists.includes(null) || declarations === null) return null;
  const claims = claimedRowsOf(rowLists as TrackerRow[][]);
  const ledger = readText(`${stateDir}/wake-ledger`) ?? "";
  const holders = new Map<string, HolderState>([...new Set(claims.map((c) => c.session))].map((session) => [session,
    { declaredAt: declarations.byClaimant.get(session)?.at ?? null, turnStartedAt: lastDeliveredTo(ledger, session) }]));
  const sessionsWithPr = new Set((prLists as NonNullable<ReturnType<typeof readNamingPrs>>[]).flatMap((p) => p.open).flatMap((pr) => sessionsOf(pr.labels)));
  return idleClaimedHours({ claims, sessionsWithPr, holders, since: now - WINDOW_MS, now, paused: pauseOf(readAccountLimitLog(stateDir), now)?.intervals ?? [] });
}

function claimedRowsOf(rowLists: TrackerRow[][]): ClaimedRow[] {
  return rowLists.flat().flatMap((row) => {
    const sessions = sessionsOf(row.labels);
    return row.claimedAt !== undefined && sessions.length === 1 ? [{ repo: row.repo, row: row.number, session: sessions[0], claimedAt: row.claimedAt }] : [];
  });
}

function sessionsOf(labels: any[] | undefined): string[] {
  return (labels ?? []).map((label) => (typeof label === "string" ? label : label?.name))
    .filter((n) => typeof n === "string" && n.startsWith(SESSION_PREFIX)).map((n: string) => n.slice(SESSION_PREFIX.length));
}


/** @param path @returns {string | null} */
export function readText(path: string): string | null {
  try { return readFileSync(path, "utf8"); } catch { return null; }
}

/**
 * The Claude pause's log. NO FILE is `""`, which is "not paused": nothing has ever been entered. A file that is there and cannot be read (a directory
 * at its path included) is `null`, which is unknown and never "not paused".
 * @param stateDir @returns {string | null}
 */
export function readAccountLimitLog(stateDir: string): string | null {
  const path = accountLimitLogPath(stateDir);
  return existsSync(path) ? readText(path) : "";
}

/**
 * @param text the log's text: `null` when it could not be read, `undefined` when nobody read it (both are unknown)
 * @param now the moment the window ends, in ms
 */
export function pauseOf(text: string | null | undefined, now: number): PauseReading | null {
  if (text === undefined || text === null) return null;
  const intervals = pausedIntervals(text, { since: now - WINDOW_MS, until: now });
  if (intervals === null) return null;
  const previous = pausedIntervals(text, { since: now - 2 * WINDOW_MS, until: now - WINDOW_MS }) ?? [];
  return { intervals, current: pausedShare(intervals), previous: pausedShare(previous) };
}

/**
 * THE CLAUDE PAUSE, read from `account-limit.ndjson`: one `enter` and one `leave` line each time the allowance is spent and resumed, and the pause
 * runs from an `enter` to the next `leave`. An `enter` with NO `leave` after it runs to `until`, the end of the window: the pause has not been said to end.
 * Clipped to the window, so a pause that began before it counts only from its start.
 * @param text the log's text, which the caller has read
 * @param window the window the pause is clipped to
 * @param window.since the window's start, in ms
 * @param window.until the window's end, in ms
 * @returns `null` when a line does not parse: UNKNOWN, never "not paused"
 */
export function pausedIntervals(text: string, { since, until }: { since: number; until: number; }): PausedInterval[] | null {
  const events = text.split("\n").filter((line) => line.trim() !== "").map(pauseEventOf);
  if (!events.every((event) => event !== null)) return null;
  const spans: PausedInterval[] = [];
  let open: number | null = null;
  for (const { kind, at } of events) {
    if (kind === "enter") open ??= at;
    else if (open !== null) { spans.push({ from: open, to: at }); open = null; }
  }
  if (open !== null) spans.push({ from: open, to: until });
  return spans.map(({ from, to }) => ({ from: Math.max(from, since), to: Math.min(to, until) })).filter(({ from, to }) => to > from);
}

/** @returns `null` for a `line` that is not JSON, has no readable time, or is neither an `enter` nor a `leave` */
function pauseEventOf(line: string): { kind: "enter" | "leave"; at: number; } | null {
  const parsed = attempt(() => JSON.parse(line) as { kind?: unknown; at?: unknown; } | null);
  if (!parsed.ok) return null;
  const { kind, at: stamp } = parsed.value ?? {};
  const at = typeof stamp === "string" ? Date.parse(stamp) : Number.NaN;
  const isPauseEvent = Number.isFinite(at) && (kind === "enter" || kind === "leave");
  return isPauseEvent ? { kind, at } : null;
}

/** @param intervals @returns {number} the share of a window `WINDOW_MS` long that the intervals cover */
function pausedShare(intervals: PausedInterval[]): number {
  return intervals.reduce((sum, { from, to }) => sum + (to - from), 0) / WINDOW_MS;
}

/**
 * THE "UNDERSPECIFIED" STOPS BY FIELD (a11ign#5117): every declared tracker's issue comments since the window opened, in ONE paginated call each
 * (`commentsSince`, in the port's directory so this file gains no `gh` call), and the lines `Underspecified: <field>` in them (`underspecifiedStops`).
 * `null` when ANY tracker's list was refused (`unknown`, never 0). `read` is the seam (`ghJson` by default).
 * @param args the inputs of the read
 * @param args.now the moment, in ms
 * @param args.declaration the project's declaration: its trackers
 * @param args.read the seam: parsed JSON, `null` when refused
 */
export function readUnderspecified({ now, declaration = homeProjectDeclaration(), read = ghJson }: { now: number; declaration?: ReturnType<typeof homeProjectDeclaration>; read?: (args: string[]) => any[] | null; }): UnderspecifiedReading | null {
  const since = now - WINDOW_MS;
  const lists = declaration.tracker.map(({ repo }) => commentsSince({ repo, since, run: read }));
  if (lists.includes(null)) return null;
  return underspecifiedReading(underspecifiedStops(lists.flat(), { since, until: now }));
}
