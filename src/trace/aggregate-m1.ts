/**
 * Split out of `src/trace/aggregate.ts` so every part stays within 500 lines (max-lines burndown, module 83 declarations).,Moved: CHANGE_KINDS, COMPACTION_SUMMARY_ESTIMATE_USD, Cut, DAYS_PER_WEEK, DEAREST, DEFERRAL_LOG_HELD, DEFINITIONS, DIFFERENCES_LISTED, DOLLAR_DECIMALS, FIRST_RANK_PERCENT, GITHUB_CLASSES, HEAD_OF_KEY, Keys, LAST_RANK_PERCENT, MOVES, MS_PER_DAY, MergedRow, Move, NOT_DERIVABLE, NOT_HELD, PERCENT, Placed, RedeliveredCause, Repeat, RepeatClass, SHARE_DECIMALS, SPAWNED, Share, Split, THURSDAY, Tally, ToolReadSum, TrackerClass, UNATTRIBUTABLE, UNPRICED_LISTED, WEEK_MS, WeekContext, addHeldRead, addToPricing, addToSeats, addToTotals, allTokens, byPullRequest, byRepository, ciReruns, claimsOf, classOfRows, cutFigures, dearest, emptySpend, emptyTally, firstTurnWindows, githubRecord, inWeek, indexByRow, indexByWakeAndSession, indexes, inputSide, isOutsideReviewWindow, isStanding, mergedByTracker, nearestRank, partialReason, perRowSpread, percent, place, placement, prKey, prRowsOf, repeatTotal, rowFigures, shareOf, spread, storeWakeCounts, subjectKeys, subjectsOfEvent, toolReadFigures, toolReadOfTurns, turnsBetweenReviews, turnsSinceQueueExit, unmerged, whyDifferent, withTurn. The reasoning each declaration carries moved with it.
 */
// @ts-check

import { reviewerTarget, rowsClosedBy } from "../wakes-per-row.ts";
import type { Tokens, TraceEvent } from "./store.ts";
import type { PullRequest, RowReading } from "../wakes-per-row.ts";

export const DEFINITIONS = [
  "WEEK: Monday 00:00:00 UTC to the next Monday (UTC is the org's clock). A merged row is in the week of its MERGE time (the last merge of the pull requests that close it). The spend figures (overhead, cache-read share, repeat waste) are by the time of the turn or event, in the same week.",
  "PER MERGED ROW: dollars and tokens are the sum of every turn the store holds for the row, over all time, not only the week (a turn naming several rows is in each, so two rows' totals are not to be added). TOKENS are all five fields: input, output, cacheRead, cacheWrite5m, cacheWrite1h. DOLLARS are the priced turns only: a row with an unpriced turn is a FLOOR (marked), and a row with no priced turn has no dollar figure. P50 and P90 are NEAREST-RANK (the value at rank ceil(p x n) of the sorted rows), no interpolation.",
  "WALL-CLOCK PER ROW: from the row's first claim record (GitHub's `claimed` event) to its merge. A row with no claim in the store has none and is counted apart.",
  "A ROW WITH NO TURN IN THE STORE has no figure at all (never 0 dollars) and is counted apart: a row merged before the store's first transcript is not a free row.",
  "OVERHEAD: turns that name no row by any route (not `row`, `rows`, a pull request that closes a merged row, nor a `touchedRows` write), as a share of the week's priced dollars and of its tokens, one line per standing session. A standing session's turn that WROTE to a row is on that row, as the store places it, and is printed as its own `on a row` figure so the share does not hide it.",
  "UNMEASURED: turns of a session no order ever named (`unnamed:<file>`) or a Codex session in no reviewer directory (`codex:<dir>`), and transcripts that could not be read. They are counted apart and are NOT overhead: nobody knows whose they were.",
  "UNPLACED: turns on a pull request that closes no row merged in the window of this reading (a review of a pull request still open). Counted apart, in no average.",
  "OPEN ROW: a row GitHub says is open at the reading, with turns in the store. Listed apart with its spend so far, in no average. A row with turns that is neither open nor merged in the weeks of this reading (merged before them, or closed with no merge) is listed beside it as OUTSIDE: its spend is real, and it is in no average either.",
  "CACHE-READ SHARE OF INPUT: cacheRead / (input + cacheRead + cacheWrite5m + cacheWrite1h), summed over every turn of the week. Output tokens are not in the denominator.",
  "REPEAT WASTE, priced from the store, each turn priced ONCE in the first class that claims it, in this order, so the classes add up: re-delivered order, re-review, re-queue, compaction, preamble reload. A class never counts a turn another class already counted; its COUNT is every occurrence.",
  "  re-delivered order: a wake whose session and ledger key (without the `@deferred` suffix) were delivered before. Dollars: every turn that wake started.",
  "    BY GATE CAUSE (the wake's own `cause`, in the same week as the class, dearest first: a cause with no derivable dollars sorts last): repeats, distinct keys, the MEDIAN GAP between a repeat and the previous delivery of its key (whenever that was), and dollars (a floor, as every dollar here). A repeat whose key carries `@deferred` is the same order re-sent after a deferral, and is its own row (`<cause> @deferred`).",
  "    EACH CAUSE'S REPEATS ARE SPLIT three ways, read from the store's GitHub record and never guessed: AFTER A CHANGE (between the previous delivery of the key and the repeat, a `claimed`, `released`, `labeled` or `unlabeled` event on the row or pull request the key names, or, for a key that carries a head sha, a `head_moved` to a different head: a row worked a second time), UNCHANGED (the store holds no such record: the order re-sent, the waste), UNEXPLAINED (the store holds no GitHub event at all for the subject, or the key names none: nothing is known, so it is in neither column). The three add up to the cause's repeats, and their dollars to its dollars.",
  "  re-review: a `reviewed` event on a pull request after an earlier one. Dollars: the turns of that pull request's reviewer session between its first review and the later one.",
  "  re-queue: an `added_to_merge_queue` after an earlier one on the same pull request. Dollars: the turns on the pull request's rows between its last unmerged exit from the queue and the re-entry.",
  "  compaction: a compaction of a session. Dollars: the INPUT side (input, cacheRead, cacheWrite; not output) of the first turn the session took after it, which re-reads the window, PLUS the summary call itself where the store holds its usage (the compaction event's `tokens`, from Claude Code's own `api_request` with `query_source: compact`; a separate API call from every turn, so no turn is counted twice). A compaction whose summary call has no usage record (every one of the 1,376 stored on 2026-10-10 when this was measured: the transcript holds none, and no process was exporting) is UNMEASURED: it is counted apart, is NOT in the dollars (which are then a FLOOR), and is never 0. Its spend is ESTIMATED, not measured: about $0.10 per call and about $16 a day, the chairman's figure (a11ign#4437, 2026-10-09), printed beside the line as an estimate and in no total.",
  "  preamble reload: a wake that is not its session's first. Dollars: the INPUT side of its first turn, the re-read of the window every wake pays; the turn's own output is the work and is not waste.",
  "  CI re-run: a check run of a name already run on the same pull request. Counted with its runner time; CI minutes are not tokens, so its dollars are `not derivable`.",
  "  deferred wait: how long a busy seat held an order before it was typed. The deferral log is not in the store (#3510), so it is `not held`, never 0.",
  "PHASE SHARE (#3511): from each merged row's waterfall (`waterfall.ts`, its own definitions): the wall-clock each phase has to ITSELF (each moment in the latest-started phase running at it; time no phase covers is `between`) and the dollars of the turns that ENDED in it, as a share of the week's merged rows' whole wall-clock (the first phase's start to the last one's end) and whole dollars. The shares add up to the whole, and a report whose do not THROWS instead of printing. A row with no phase record in the store (its GitHub events not read) has no waterfall, is counted apart and is in no share. Dollars are the priced turns only, so a row with an unpriced turn makes them a floor (marked).",
  "DEAREST PHASE (#3511): for each of the ten dearest rows, the phase whose turns cost most (priced dollars, a floor when a turn is unpriced) and the phase with the most wall-clock to itself, each with its share of that row's. The row's dollars here are the waterfall's own (the turns on the row and on the pull requests that close it), so they can differ from the per-row figure above, which also places a standing lead's `touched` write.",
  "BY REPOSITORY (#3967): the week's merged rows grouped by the repository of the LAST pull request that closed them (`MergedRow.repo`: a row closed by pull requests in two repositories is by the one that merged last), with the same per-row figures as above (tokens and dollars per row, P50 and P90, the count of rows behind them) for each repository. A repository with no merged row that week prints no figure, never 0.",
  "BEFORE AND AFTER THE MOVE (#3967): for atomaut and lab, the weeks before the row that moved the package against the weeks after it, each week its own population and never pooled. The move's time is the closing time of its row (agent-org #2974, lab #2703), read from GitHub. A week that holds the move is the MOVE WEEK and is on neither side. AFTER is the rows merged in the package's own repository. BEFORE is the rows merged in the primary repository whose pull requests changed ONLY paths under the package's old directory (`packages/agent-org/`, `packages/lab/`), read from `git log --first-parent` of the primary checkout's `origin/main`, as last fetched (a squash commit ending `(#n)` is read the same way): a row with a pull request that changed paths both under it and elsewhere is MIXED and a row with a pull request not found there is `paths not read`, and neither is on a side. Until a whole week has passed after the move the after side prints `not held`, never 0.",
  "FIRST-TURN SIZE (#3967): the window of the first turn of a transcript, `input + cacheRead + cacheWrite5m + cacheWrite1h`, P50 and P90, over the first turns of the per-row sessions (a spawned `worker-<n>` or `reviewer-<n>`) of the rows in the cut, NEVER of a standing seat, whose first turn is not a start-up. A transcript's first turn is its earliest turn in the store that is not a subagent's. It holds everything the session loads before it can act, and the order it was woken with: the fixed start-up context (the system prompt, the tool definitions, `CLAUDE.md`, `.claude/rules`, the memory index) is in it and is not separated from the order, so this figure is the start-up context plus one order. A cut with no such first turn in the store prints `not held`.",
  "TOOL-READ TOKENS (#3967): the tokens that `Read`, `Grep` and `Glob` results added to the window, MEASURED and not guessed (the store's `toolRead`, defined there): the window of the turn that carries a result, less the window of the message before it, less that message's own output. Summed per row and shown per tool, and as a share of the tokens (all five fields) of the turns that have the figure. Cache reads dominate that denominator and a result is counted once here and read again on every later turn, so the share is small by construction. A Codex reviewer's turns have no figure (its tools are not Claude's) and are in no denominator. A message that called more than one tool is `mixed`: it is in the total and in no per-tool figure, and it can hold results of a tool that is none of the three, so the total is not a floor on reads alone. It holds the few tokens of framing around a result, and counts a result at what the model was charged, which for code is about 2.5 characters a token (a characters-divided-by-four figure reads about half of it, and is never printed here). CHECKED on 20 single-result `Read` calls against their own character counts (2026-10-07): derived tokens are a median 1.76 times characters/4 (p10 1.59), and 5 of the 20 are 3.4 to 16 times it, because whatever else entered the window with the result is in the growth (a nested memory file loaded by the read is in two of them; three are unexplained). On this host the sessions call `Read` far less than `Bash` and have no `Grep` or `Glob` tool (357 `Read` against 11,084 `Bash` calls in three days of transcripts, counted 2026-10-07), so most of what they read through tools is a `Bash` result and is NOT in this figure, and Grep and Glob print 0 because they are not called, not because they were not measured. A turn whose window cannot be read that way (a prompt, an order or a compaction between, a window that shrank) is `not derivable`, and a turn stored before the reader has no figure (`not held`): either makes the row's figure a FLOOR (marked), and a cut whose rows have none prints `not held`.",
  "WAKES, against wakes-per-row: for the rows of the week, the store's count of the wakes of the row's own worker and reviewer sessions (a reviewer's only inside its pull request's open-to-merge window, as wakes-per-row places them) is compared with wakes-per-row's `wakes` for the same row. The week prints how many rows agree and the reason for each that does not.",
];

export const MS_PER_DAY = 24 * 60 * 60 * 1000;

export const DAYS_PER_WEEK = 7;

export const WEEK_MS = DAYS_PER_WEEK * MS_PER_DAY;

export const THURSDAY = 3; // 1970-01-01 was a Thursday, and a Monday-first week numbers Thursday 3

export const FIRST_RANK_PERCENT = 50;

const LAST_RANK_PERCENT = 90;

export const PERCENT = 100;

export const DEAREST = 10;

export const UNPRICED_LISTED = 5;

export const DIFFERENCES_LISTED = 8;

/** The classes read off GitHub's events, which a week with unread rows holds only part of. */
export const GITHUB_CLASSES = new Set(["rereview", "requeue", "ci-rerun"]);

export const DOLLAR_DECIMALS = 4;

export const SHARE_DECIMALS = 1;

export const NOT_DERIVABLE = "not derivable";

export const NOT_HELD = "not held";

/** The deferral log (#3510) is not merged: this is the one place that says so, and the reader is added with the log. */
export const DEFERRAL_LOG_HELD = false;

export type MergedRow = { row: number; repo: string; firstOpenedAt: number; lastOpenedAt: number; mergedAt: number; pulls: number[]; };

export type Tally = { dollars: number; priced: number; unpriced: number; turns: number; tokens: number; };

export type Share = { count: number; dollars: number | typeof NOT_DERIVABLE; floor: boolean; tokens: number; unpriced: number; };

export type Split = Record<"afterChange" | "unchanged" | "unexplained", Share>;

export type RedeliveredCause = { cause: string; deferred: boolean; count: number; keys: number; medianGapMs: number | null; dollars: number | typeof NOT_DERIVABLE; floor: boolean; tokens: number; unpriced: number; split: Split; };

export type RepeatClass = { id: string; label: string; count: number; dollars: number | typeof NOT_DERIVABLE | typeof NOT_HELD; floor: boolean; tokens: number; unpriced?: number; unmeasured?: number; ms?: number; causes?: RedeliveredCause[]; split?: Split; };

export type Keys = { rowRepo: string; org: string; prRows: Map<string, number[]>; };

const UNATTRIBUTABLE = /^(unnamed|codex):/;

export type Placed = { turn: TraceEvent; kind: "rowed" | "unplaced" | "unmeasured" | "overhead"; rows?: number[]; };

/** A merged row's tracker by its Region (`row-tracker.ts`): `product` or `org`; `unclassified` when the Region was not read, or read as unreadable. */
export type TrackerClass = "product" | "org" | "unclassified";

export type Repeat = { events: TraceEvent[]; turns: TraceEvent[]; keys: Keys; at: number; claimed: Set<string>;
  turnsOf: { wake: Map<string, TraceEvent[]>; session: Map<string, TraceEvent[]>; row: Map<number, TraceEvent[]>; }; };

/** What counts as a change to an order's subject: the claim, a release, or a wait label going on or off. A head moving counts only for a key that names a head. */
export const CHANGE_KINDS = new Set(["claimed", "released", "labeled", "unlabeled"]);

/** The head a pull request's key carries (`worker-2667/pr-checks-failing/pr-2669/ed8208fe`): the gate's short prefix of the sha. A settled-red key may end `/conflicting` or `/refail-<n>` after it. */
export const HEAD_OF_KEY = /\/pr-(?:[\w.-]+#)?\d+\/([0-9a-f]{7,40})(?:\/(?:conflicting|refail-\d+))?$/;

/** What GitHub saw of each row and pull request, by subject key. */
export function githubRecord(events: TraceEvent[], keys: Keys) {
  const record: Map<string, TraceEvent[]> = new Map();
  for (const event of events.filter((candidate) => candidate.source === "github")) {
    for (const subject of subjectKeys(event, keys)) record.set(subject, [...(record.get(subject) ?? []), event]);
  }
  return record;
}

/** The rows and pull requests a subject names, as keys that cannot be mistaken for one another. */
export const subjectKeys = (named: Partial<TraceEvent>, keys: Keys) => [
  ...[named.row, ...(named.rows ?? [])].filter((row) => typeof row === "number").map((row) => `row ${row}`),
  ...[named.pr, ...(named.prs ?? [])].filter((pr) => typeof pr === "number").map((pr) => prKey(keys, named.repo ?? null, pr)),
];

/** The per-call figure the chairman gave for a compaction's summary call (a11ign#4437, 2026-10-09). An ESTIMATE, printed as one: it is in no dollar figure. */
export const COMPACTION_SUMMARY_ESTIMATE_USD = 0.1;

/** The per-row sessions: a spawned worker or reviewer belongs to one row or pull request, so its first turn is a start-up for that row. */
const SPAWNED = /^(worker|reviewer)-/;

/** The two packages that left the primary repository, and the row that moved each: `at` is that row's closing time, which the caller reads (`null` when it could not). */
export type Move = { name: string; repo: string; row: number; oldDir: string; at: number | null; };

export const MOVES = [
  { name: "agent-org", repo: "a11ign/agent-org", row: 2974, oldDir: "packages/agent-org/" },
  { name: "lab", repo: "a11ign/lab", row: 2703, oldDir: "packages/lab/" },
];

export type Cut = ReturnType<typeof cutFigures>;

type ToolReadSum = { notHeld: number; notDerivable: number; unmeasured: number; heldTurns: number; heldTokens: number; total: number; mixed: number; byTool: Record<"Read" | "Grep" | "Glob", number>; };

/** What every week of one reading is computed from. `events` are repriced. */
export type WeekContext = {
  events: TraceEvent[]; traceEvents: TraceEvent[]; turns: TraceEvent[]; placed: Placed[]; turnsOf: Repeat["turnsOf"]; byRow: Map<number, Tally>; keys: Keys;
  everyMerge: MergedRow[]; claims: Map<number, number>; wakeCounts: Map<number, number>; unreadSet: Set<number>; cutHeld: Parameters<typeof cutFigures>[1];
  now: number; held: { from: number | null; basis: string; }; readings: Map<number, RowReading[]>; unreadable: string[];
  trackerOf: Map<number, TrackerClass> | null; moves: Move[]; pullPaths: Map<string, string[]>;
};

export function mergedByTracker(merged: MergedRow[], trackerOf: Map<number, TrackerClass> | null) {
  const mergedBy: Record<TrackerClass, number> = { product: 0, org: 0, unclassified: 0 };
  for (const entry of merged) mergedBy[trackerOf?.get(entry.row) ?? "unclassified"] += 1;
  return mergedBy;
}

/**
 * Why the week is partial, or `null` when the store holds all of it.
 */
export function partialReason({ start, now, held, unread, regionsUnread }: { start: number; now: number; held: { from: number | null; basis: string; }; unread: number; regionsUnread: number; }): string | null {
  const reasons = [];
  if (start + WEEK_MS > now) reasons.push("the week is not over");
  if (unread > 0) reasons.push(`GitHub's events are not yet read for ${unread} of its merged rows (a second run continues; the claims, reviews, queue entries and CI runs of those rows are missing)`);
  if (regionsUnread > 0) reasons.push(`the Region of ${regionsUnread} of its merged rows is not read (their turns are UNCLASSIFIED, so the product and org split is not whole)`);
  if (held.from === null) reasons.push(`the store's window is unknown (${held.basis})`);
  else if (start < held.from) reasons.push(`the store holds transcripts only from ${new Date(held.from).toISOString()} (${held.basis})`);
  return reasons.length === 0 ? null : reasons.join("; ");
}

export function indexes({ events, keys }: { events: TraceEvent[]; keys: Keys; }) {
  const turns = events.filter((event) => event.kind === "turn").sort((a, b) => a.at - b.at || a.id.localeCompare(b.id));
  const placed = turns.map((turn) => ({ turn, ...place(turn, keys) }));
  const byRow: Map<number, Tally> = new Map();
  const turnsOf: { wake: Map<string, TraceEvent[]>; session: Map<string, TraceEvent[]>; row: Map<number, TraceEvent[]>; } = { wake: new Map(), session: new Map(), row: new Map() };
  for (const entry of placed) {
    indexByWakeAndSession(entry.turn, turnsOf);
    if (entry.kind === "rowed") indexByRow(entry, { byRow, turnsOfRow: turnsOf.row });
  }
  return { turns, placed, byRow, turnsOf, firstWindows: firstTurnWindows(turns) };
}

function indexByWakeAndSession(turn: TraceEvent, { wake, session }: Repeat["turnsOf"]) {
  if (turn.wakeId) wake.set(turn.wakeId, [...(wake.get(turn.wakeId) ?? []), turn]);
  session.set(turn.session, [...(session.get(turn.session) ?? []), turn]);
}

function indexByRow({ turn, rows }: { turn: TraceEvent; rows: number[]; }, { byRow, turnsOfRow }: { byRow: Map<number, Tally>; turnsOfRow: Map<number, TraceEvent[]>; }) {
  for (const row of rows) {
    byRow.set(row, withTurn(byRow.get(row) ?? emptyTally(), turn));
    turnsOfRow.set(row, [...(turnsOfRow.get(row) ?? []), turn]);
  }
}

function place(turn: TraceEvent, keys: Keys): { kind: "rowed"; rows: number[]; } | { kind: "unplaced" | "unmeasured" | "overhead"; } {
  const { rows, unresolved } = subjectsOfEvent(turn, keys);
  if (rows.length > 0) return { kind: "rowed", rows };
  if (unresolved) return { kind: "unplaced" };
  return { kind: UNATTRIBUTABLE.test(turn.session) ? "unmeasured" : "overhead" };
}

/** The window of each transcript's first turn, by turn id: its earliest turn in the store that is a main thread's, Claude's own. `turns` are in time order. */
function firstTurnWindows(turns: TraceEvent[]): Map<string, number> {
  const first: Map<string, TraceEvent> = new Map();
  for (const turn of turns) {
    const isSkippedTurn = !turn.tokens || turn.sidechain === true || turn.harness === "codex";
    if (!isSkippedTurn && turn.transcript && !first.has(turn.transcript)) first.set(turn.transcript, turn);
  }
  return new Map([...first.values()].map((turn) => [turn.id, inputSide((turn.tokens as Tokens))]));
}

/**
 * Where a row merged in the primary repository belongs to a package that has since left it, by what its pull requests changed: `package` when every changed path of every pull request is under the
 * package's old directory, `mixed` when some are and some are not, `other` when none is, `unread` when the paths of one of its pull requests were not read.
 */
export function placement(merged: MergedRow, { move, pullPaths }: { move: Move; pullPaths: Map<string, string[]>; }): "package" | "mixed" | "other" | "unread" {
  const lists = merged.pulls.map((pull) => pullPaths.get(`${merged.repo}#${pull}`));
  if (lists.some((paths) => paths === undefined || paths.length === 0)) return "unread";
  const paths = lists.flatMap((list) => (list as string[]));
  const inside = paths.filter((path) => path.startsWith(move.oldDir)).length;
  if (inside === paths.length) return "package";
  return inside > 0 ? "mixed" : "other";
}

export function byRepository(rows: ReturnType<typeof rowFigures>[], held: Parameters<typeof cutFigures>[1]) {
  const repos = [...new Set(rows.map((row) => row.repo))].sort();
  return repos.map((repo) => ({ repo, ...cutFigures(rows.filter((row) => row.repo === repo), held) }));
}

/**
 * One cut of the week's rows (a repository, or one side of a move): the per-row figures, the first-turn size and the tokens read through tools.
 */
export function cutFigures(rows: ReturnType<typeof rowFigures>[], { turnsOfRow, firstWindows }: { turnsOfRow: Map<number, TraceEvent[]>; firstWindows: Map<string, number>; }) {
  const spawnedFirst = rows.flatMap((row) => turnsOfRow.get(row.row) ?? []).filter((turn) => SPAWNED.test(turn.session) && firstWindows.has(turn.id));
  const first = new Map(spawnedFirst.map((turn) => [turn.id, (firstWindows.get(turn.id) as number)]));
  const reads = rows.filter((row) => row.held).map((row) => toolReadOfTurns(turnsOfRow.get(row.row) ?? []));
  return { ...perRowSpread(rows), firstTurn: spread([...first.values()]), toolRead: toolReadFigures(reads) };
}

export function perRowSpread(rows: ReturnType<typeof rowFigures>[]) {
  const held = rows.filter((row) => row.held);
  const priced = held.filter((row) => row.dollars !== null);
  return {
    rows: rows.length, noTurns: rows.length - held.length, noPrice: held.length - priced.length, floors: priced.filter((row) => row.floor).length,
    dollars: spread(priced.map((row) => (row.dollars as number))), tokens: spread(held.map((row) => (row.tokens as number))),
    wallClock: spread(rows.flatMap((row) => (row.wallClockMs === null ? [] : [row.wallClockMs]))), noClaim: rows.filter((row) => row.wallClockMs === null).length,
  };
}

/** `rows` are the rows of a cut that have turns. */
function toolReadFigures(rows: ReturnType<typeof toolReadOfTurns>[]) {
  const held = rows.filter((row) => row.heldTurns > 0);
  const sum = (pick: (row: typeof held[number]) => number) => held.reduce((all, row) => all + pick(row), 0);
  const tokens = sum((row) => row.heldTokens);
  return {
    rows: held.length, notHeldRows: rows.length - held.length, floorRows: held.filter((row) => row.notHeld > 0 || row.notDerivable > 0).length, notDerivableTurns: sum((row) => row.notDerivable),
    total: sum((row) => row.total), mixed: sum((row) => row.mixed), byTool: { Read: sum((row) => row.byTool.Read), Grep: sum((row) => row.byTool.Grep), Glob: sum((row) => row.byTool.Glob) },
    share: tokens > 0 ? sum((row) => row.total) / tokens : null, perRow: spread(held.map((row) => row.total)),
  };
}

const spread = (values: number[]) => ({ n: values.length, p50: nearestRank(values, FIRST_RANK_PERCENT), p90: nearestRank(values, LAST_RANK_PERCENT) });

export function nearestRank(values: number[], percent: number): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.max(0, Math.ceil((percent / PERCENT) * sorted.length) - 1)];
}

export const percent = (value: number | null) => (value === null ? "n/a" : `${(value * PERCENT).toFixed(SHARE_DECIMALS)}%`);

/**
 * What the turns of one row read through tools. A turn with no field was stored before the reader (`notHeld`), one with a field and no tokens could not be derived (`notDerivable`), and a Codex
 * reviewer's turn is `unmeasured` (its tools are not Claude's): none of the three is in `heldTokens`, the tokens of the turns that do have the figure, which is what a share is of.
 */
function toolReadOfTurns(turns: TraceEvent[]) {
  const read: ToolReadSum = { notHeld: 0, notDerivable: 0, unmeasured: 0, heldTurns: 0, heldTokens: 0, total: 0, mixed: 0, byTool: { Read: 0, Grep: 0, Glob: 0 } };
  for (const turn of turns) {
    const { toolRead } = turn;
    if (turn.harness === "codex") read.unmeasured += 1;
    else if (toolRead === undefined) read.notHeld += 1;
    else addHeldRead(read, turn, toolRead);
  }
  read.total = read.mixed + read.byTool.Read + read.byTool.Grep + read.byTool.Glob;
  return read;
}

function addHeldRead(accumulator: ToolReadSum, turn: TraceEvent, toolRead: Exclude<TraceEvent["toolRead"], undefined>) {
  accumulator.heldTurns += 1;
  accumulator.heldTokens += turn.tokens ? allTokens(turn.tokens) : 0;
  if (toolRead === null) return;
  if (toolRead.tokens === null) accumulator.notDerivable += 1;
  else if (toolRead.tool === "mixed") accumulator.mixed += toolRead.tokens;
  else accumulator.byTool[toolRead.tool] += toolRead.tokens;
}

/**
 * Why the store's count of a row's wakes and wakes-per-row's differ, from what is known of the two: a row wakes-per-row could not measure, a row claimed before the store's
 * ingest window (its first transcripts are not here), else UNEXPLAINED, which is printed as such and counted.
 */
export function whyDifferent({ reading, claimedAt, heldFrom, store }: { reading: RowReading | undefined; claimedAt: number | null; heldFrom: number | null; store: number; }) {
  if (!reading) return "wakes-per-row has no reading for this row (it is not among the rows merged in its window)";
  if (!reading.measured) return `wakes-per-row has it UNMEASURED (${reading.unmeasured})`;
  if (heldFrom !== null && claimedAt !== null && claimedAt < heldFrom) return `the store starts at its ingest window (${new Date(heldFrom).toISOString()}), after the row was claimed`;
  return `UNEXPLAINED: the store holds ${store} wakes and wakes-per-row ${reading.wakes}`;
}

/**
 * How many wakes of each row's own worker and reviewer sessions the store holds, by wakes-per-row's placement rule (a reviewer's wake counts only inside its pull request's
 * open-to-merge window). The standing leads' wakes naming the row are the store's alone and are not in this count.
 */
export function storeWakeCounts({ events, keys, pulls }: { events: TraceEvent[]; keys: Keys; pulls: PullRequest[]; }): Map<number, number> {
  const windows = new Map(pulls.map((pull) => [`${pull.repo}#${pull.number}`, { from: Date.parse(pull.createdAt), to: Date.parse(pull.mergedAt) }]));
  const counts: Map<number, number> = new Map();
  for (const wake of events.filter((event) => event.kind === "wake" && /^(worker|reviewer)-/.test(event.session))) {
    if (isOutsideReviewWindow(wake, windows, keys.rowRepo)) continue;
    for (const row of subjectsOfEvent(wake, keys).rows) counts.set(row, (counts.get(row) ?? 0) + 1);
  }
  return counts;
}

/**
 * The rows an event names, and the pull requests it names that close no known row. A `touched` write counts only for a turn: a wake names its subject by the order.
 */
function subjectsOfEvent(event: TraceEvent, keys: Keys): { rows: number[]; unresolved: boolean; } {
  const rows = new Set([event.row, ...(event.rows ?? []), ...(event.touchedRows ?? [])].filter((row) => typeof row === "number"));
  const named = [event.pr, ...(event.prs ?? [])].filter((pr) => typeof pr === "number").map((pr) => prKey(keys, event.repo, pr));
  named.push(...(event.touchedPrs ?? []).map((pr) => prKey(keys, null, pr)));
  let resolved = rows.size > 0;
  for (const key of named) {
    for (const row of keys.prRows.get(key) ?? []) rows.add(row);
    resolved ||= (keys.prRows.get(key) ?? []).length > 0;
  }
  return { rows: [...rows].sort((a, b) => a - b), unresolved: named.length > 0 && !resolved };
}

function isOutsideReviewWindow(wake: TraceEvent, windows: Map<string, { from: number; to: number; }>, rowRepo: string): boolean {
  const target = reviewerTarget(wake.session, rowRepo);
  if (!target) return false;
  const inside = windows.get(`${target.repo}#${target.number}`);
  return !(inside && wake.at >= inside.from && wake.at <= inside.to);
}

/** The headline: the dollars of the classes that have a derivation, a floor when any class has a turn it could not price (the tokens are every class's: they are measured). */
export function repeatTotal(classes: RepeatClass[]) {
  const priced = classes.filter((entry) => typeof entry.dollars === "number");
  return { dollars: priced.reduce((sum, entry) => sum + (entry.dollars as number), 0), floor: classes.some((entry) => entry.floor), tokens: classes.reduce((sum, entry) => sum + entry.tokens, 0) };
}

export function turnsBetweenReviews({ key, reviews, later }: { key: string; reviews: TraceEvent[]; later: TraceEvent[]; }, { turns, keys, at }: Pick<Repeat, "turns" | "keys" | "at">) {
  const reviewers = turns.filter((turn) => { const target = reviewerTarget(turn.session, keys.rowRepo); return target !== null && `${target.repo}#${target.number}` === key; });
  return reviewers.filter((turn) => turn.at > reviews[0].at && turn.at <= later[later.length - 1].at && inWeek(turn, at));
}

/** The events of one kind, by pull request key, in time order. */
export function byPullRequest(events: TraceEvent[], kind: string, keys: Keys) {
  const groups: Map<string, TraceEvent[]> = new Map();
  for (const event of events.filter((candidate) => candidate.kind === kind && typeof candidate.pr === "number").sort((a, b) => a.at - b.at)) {
    const key = prKey(keys, event.repo, (event.pr as number));
    groups.set(key, [...(groups.get(key) ?? []), event]);
  }
  return groups;
}

export function turnsSinceQueueExit({ key, entry, previous }: { key: string; entry: TraceEvent; previous: TraceEvent; }, { exits, keys, turnsOfRow }: { exits: Map<string, TraceEvent[]>; keys: Keys; turnsOfRow: Map<number, TraceEvent[]>; }) {
  const exit = (exits.get(key) ?? []).filter((candidate) => candidate.outcome === "unmerged" && candidate.at < entry.at).pop();
  const from = exit?.at ?? previous.at;
  return (keys.prRows.get(key) ?? []).flatMap((row) => (turnsOfRow.get(row) ?? []).filter((turn) => turn.at > from && turn.at <= entry.at));
}

export function ciReruns({ events, keys, at }: Repeat): RepeatClass {
  const runs = events.filter((event) => event.kind === "ci_run" && typeof event.pr === "number");
  const seen = new Set();
  const again = runs.sort((a, b) => a.at - b.at).filter((run) => {
    const key = `${prKey(keys, run.repo, (run.pr as number))}\t${run.name}`;
    const repeat = seen.has(key);
    seen.add(key);
    return repeat && inWeek(run, at);
  });
  const ms = again.reduce((sum, run) => sum + Math.max(0, (run.completedAt ?? run.startedAt ?? 0) - (run.startedAt ?? 0)), 0);
  return { id: "ci-rerun", label: "CI re-runs", count: again.length, dollars: NOT_DERIVABLE, floor: false, tokens: 0, ms };
}

export const inWeek = (event: TraceEvent, at: number) => event.at >= at && event.at < at + WEEK_MS;

/** `a11ign/a11ign#3513`: the pull request's key, whatever repository it is in. `repo` is the store's short name, `null` for the primary. */
const prKey = (keys: Keys, repo: string | null, number: number) => `${repo === null ? keys.rowRepo : `${keys.org}/${repo}`}#${number}`;

/** The dearest first; a tie in dollars is broken by tokens, then by row number, so two runs print the same list. */
export function dearest(rows: ReturnType<typeof rowFigures>[]) {
  return rows.filter((row) => row.dollars !== null)
    .sort((a, b) => (b.dollars as number) - (a.dollars as number) || (b.tokens as number) - (a.tokens as number) || a.row - b.row).slice(0, DEAREST);
}

export function rowFigures(merged: MergedRow, { byRow, claims }: { byRow: Map<number, Tally>; claims: Map<number, number>; }) {
  const tally = byRow.get(merged.row);
  const claimedAt = claims.get(merged.row) ?? null;
  const base = { row: merged.row, repo: merged.repo, mergedAt: merged.mergedAt, wallClockMs: claimedAt === null ? null : Math.max(0, merged.mergedAt - claimedAt) };
  if (!tally || tally.turns === 0) return { ...base, held: false, turns: 0, tokens: null, dollars: null, floor: false, unpriced: 0 };
  return { ...base, held: true, turns: tally.turns, tokens: tally.tokens, dollars: tally.priced > 0 ? tally.dollars : null, floor: tally.unpriced > 0, unpriced: tally.unpriced };
}

/** The first claim record of each row: the earliest `claimed` event, in one pass. */
export function claimsOf(events: TraceEvent[]): Map<number, number> {
  const first: Map<number, number> = new Map();
  for (const event of events) {
    if (event.kind === "claimed" && typeof event.row === "number") first.set(event.row, Math.min(first.get(event.row) ?? event.at, event.at));
  }
  return first;
}

export function addToTotals(accumulator: ReturnType<typeof emptySpend>, { turn, kind, rows }: Placed, trackerOf: Map<number, TrackerClass>) {
  accumulator.all = withTurn(accumulator.all, turn);
  accumulator[kind] = withTurn(accumulator[kind], turn);
  if (kind === "rowed") {
    const tracker = classOfRows(rows ?? [], trackerOf);
    accumulator.byTracker[tracker] = withTurn(accumulator.byTracker[tracker], turn);
  }
}

export function addToSeats(accumulator: ReturnType<typeof emptySpend>, { turn, kind }: Placed) {
  if (kind === "overhead" && isStanding(turn.session)) accumulator.standingSeats = withTurn(accumulator.standingSeats, turn);
  else if (kind === "overhead") accumulator.otherOverhead = withTurn(accumulator.otherOverhead, turn);
  const standingSeat = kind === "overhead" || (kind === "rowed" && isStanding(turn.session));
  if (standingSeat) {
    const own = accumulator.standing.get(turn.session) ?? { ...emptyTally(), onRows: emptyTally() };
    accumulator.standing.set(turn.session, kind === "overhead" ? withTurn(own, turn) : { ...own, onRows: withTurn(own.onRows, turn) });
  }
}

/** A standing lead: not a spawned worker or reviewer, which belong to one row or pull request. */
const isStanding = (session: string) => !/^(worker|reviewer)-/.test(session) && !UNATTRIBUTABLE.test(session);

export function addToPricing(accumulator: ReturnType<typeof emptySpend>, turn: TraceEvent) {
  if (typeof turn.costUsd !== "number") accumulator.unpricedModels.set(String(turn.model), (accumulator.unpricedModels.get(String(turn.model)) ?? 0) + 1);
  if (turn.harness === "codex" && typeof turn.costUsd === "number") accumulator.pricedCodex = withTurn(accumulator.pricedCodex, turn);
  else if (turn.harness === "codex") accumulator.unpricedCodex = withTurn(accumulator.unpricedCodex, turn);
  if (turn.tokens) {
    accumulator.input.cacheRead += turn.tokens.cacheRead;
    accumulator.input.side += inputSide(turn.tokens);
  }
}

export const inputSide = (tokens: Tokens) => tokens.input + tokens.cacheRead + tokens.cacheWrite5m + tokens.cacheWrite1h;

/** `tally` with `turn` counted in: one more turn, its tokens, and its dollars when it is priced. The caller's tally is not changed. PURE. */
function withTurn<T extends Tally>(tally: T, turn: TraceEvent): T {
  const counted = { ...tally, turns: tally.turns + 1, tokens: tally.tokens + (turn.tokens ? allTokens(turn.tokens) : 0) };
  if (typeof turn.costUsd === "number") return { ...counted, dollars: tally.dollars + turn.costUsd, priced: tally.priced + 1 };
  return { ...counted, unpriced: tally.unpriced + 1 };
}

export const allTokens = (tokens: Tokens) => tokens.input + tokens.output + tokens.cacheRead + tokens.cacheWrite5m + tokens.cacheWrite1h;

export function emptySpend() {
  return {
    all: emptyTally(), rowed: emptyTally(), unplaced: emptyTally(), unmeasured: emptyTally(), overhead: emptyTally(),
    byTracker: ({ product: emptyTally(), org: emptyTally(), unclassified: emptyTally() } as Record<TrackerClass, Tally>),
    standingSeats: emptyTally(), // the no-row turns of a standing lead: INSIDE overhead, never split by a ratio (the brief's "standing seats, not attributed")
    otherOverhead: emptyTally(), // the no-row turns that are not a standing lead's: overhead less the standing seats
    standing: new Map<string, Tally & { onRows: Tally; }>(), input: { cacheRead: 0, side: 0 }, unpricedModels: new Map<string, number>(),
    unpricedCodex: emptyTally(), // a Codex model PRICES has no row for (#4055): these turns are in no dollar figure, so they are counted on their own line and not inside a total
    pricedCodex: emptyTally(), // the Codex turns that DO have a sourced rate (#4076): inside the dollar totals, and shown again on a line of their own so the Claude part can be read off
  };
}

const emptyTally = (): Tally => ({ dollars: 0, priced: 0, unpriced: 0, turns: 0, tokens: 0 });

/** The one tracker of a turn's rows, or `unclassified` when they are of both (or a row's Region is not read). */
function classOfRows(rows: number[], trackerOf: Map<number, TrackerClass>): TrackerClass {
  const classes = new Set(rows.map((row) => trackerOf.get(row) ?? "unclassified"));
  return classes.size === 1 ? [...classes][0] : "unclassified";
}

export function shareOf(part: Tally, whole: Tally) {
  return { dollars: whole.dollars > 0 ? part.dollars / whole.dollars : null, tokens: whole.tokens > 0 ? part.tokens / whole.tokens : null };
}

/**
 * Pull request key -> the rows its body closes (a pull request that closes none is not in it).
 */
export function prRowsOf(pulls: PullRequest[], rowRepo: string): Map<string, number[]> {
  const closing = pulls.map((pull) => ([`${pull.repo}#${pull.number}`, rowsClosedBy(pull.body ?? "", rowRepo)] as [string, number[]]));
  return new Map(closing.filter(([, rows]) => rows.length > 0));
}

/**
 * Rows with turns and no merge IN THIS READING, split by what GitHub says of them: still open (`openRows`, read at the run), or not open and not merged in the window of this
 * reading (merged before it, or closed with no merge): their spend is real and in no average. With `openRows` unknown, none is called open.
 */
export function unmerged({ byRow, merged, openRows }: { byRow: Map<number, Tally>; merged: MergedRow[]; openRows: number[] | null; }) {
  const done = new Set(merged.map((entry) => entry.row));
  const stillOpen = new Set(openRows ?? []);
  const listed = [...byRow].filter(([row]) => !done.has(row)).map(([row, tally]) => ({
    row, status: (stillOpen.has(row) ? "open" : "outside") as "open" | "outside", turns: tally.turns, tokens: tally.tokens,
    dollars: tally.priced > 0 ? tally.dollars : null, floor: tally.unpriced > 0,
  })).sort((a, b) => (b.dollars ?? -1) - (a.dollars ?? -1) || b.tokens - a.tokens || a.row - b.row);
  return { open: listed.filter((entry) => entry.status === "open"), outside: listed.filter((entry) => entry.status === "outside"), openKnown: openRows !== null };
}
