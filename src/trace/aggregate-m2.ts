/**
 * Split out of `src/trace/aggregate.ts` so every part stays within 500 lines (max-lines burndown, module 58 declarations).,Moved: CHANGES, DEFERRED_MARK, Part, Priced, SUM_TOLERANCE, WakeDifference, Waterfall, addSpend, addTokensAndCost, aggregate, byRepoLines, causesOf, changeOf, claimAndPrice, classOf, compactions, compareWakes, compareWeeks, completenessOf, count, countedPhases, cutLines, day, dearestPhase, deferredWaits, dollars, dollarsOf, figuresOf, firstTurnText, groupByReason, moveLines, moveOfWeek, moveWeekLines, noteDelivery, partsOf, phaseFigures, phaseShares, placedText, preambles, priceOnce, redelivered, repeatClasses, repeatsOf, requeues, rereviews, spendFigures, spendOf, splitOf, sumPriced, summaryCalls, toolReadText, total, totalOf, trackerLines, wakeDifferences, wakeLines, weekReport, weekStart. The reasoning each declaration carries moved with it.
 */
// @ts-check

import { costOf, eventsForRow, repriceEvents, subjectOf, subjectsOf } from "./store.ts";
import { waterfall } from "./waterfall.ts";
import { BETWEEN, PHASES } from "./waterfall-reading.ts";
import { mergedRows } from "../wakes-per-row.ts";
import type { Tokens, TraceEvent } from "./store.ts";
import type { PullRequest, RowReading } from "../wakes-per-row.ts";
import {
  CHANGE_KINDS, DAYS_PER_WEEK, DEFERRAL_LOG_HELD, DIFFERENCES_LISTED, DOLLAR_DECIMALS,
  FIRST_RANK_PERCENT, HEAD_OF_KEY, MS_PER_DAY, NOT_DERIVABLE, NOT_HELD, THURSDAY,
  UNPRICED_LISTED, WEEK_MS, addToPricing, addToSeats, addToTotals, allTokens, byPullRequest,
  byRepository, ciReruns, claimsOf, cutFigures, dearest, emptySpend, githubRecord, inWeek,
  indexes, inputSide, mergedByTracker, nearestRank, partialReason, perRowSpread, percent,
  placement, prRowsOf, repeatTotal, rowFigures, shareOf, storeWakeCounts, subjectKeys,
  turnsBetweenReviews, turnsSinceQueueExit, unmerged, whyDifferent,
} from "./aggregate-m1.ts";
import type {
  Cut, Keys, MergedRow, Move, Placed, RedeliveredCause, Repeat, RepeatClass, Share, Split, Tally,
  TrackerClass, WeekContext,
} from "./aggregate-m1.ts";

const SUM_TOLERANCE = 1e-9;

type Waterfall = ReturnType<typeof waterfall>;

type Priced = { dollars: number; tokens: number; floor: boolean; priced: number; unpriced: number; };

const DEFERRED_MARK = "@deferred:";

const CHANGES = (["afterChange", "unchanged", "unexplained"] as const);

type Part = { count: number; priced: ReturnType<typeof priceOnce>; };

type WakeDifference = { row: number; store: number; wakesPerRow: number | null; reason: string; };

/** One move across the report's weeks, each week its own line and never pooled. */
export function moveLines(report: ReturnType<typeof aggregate>, index: number) {
  const move = report.moves[index];
  if (move.at === null) return [`BEFORE AND AFTER THE MOVE, ${move.name} (#${move.row}): ${NOT_HELD}: the closing time of the row was not read, so no week can be placed on a side`];
  const moveWeek = weekStart(move.at);
  const lines = [`BEFORE AND AFTER THE MOVE, ${move.name} (#${move.row}, closed ${new Date(move.at).toISOString()}; ${move.repo}, before it packages/${move.name}/ of the primary repository). Each week is its own population; the week of the move is on neither side:`];
  for (const week of report.weeks) lines.push(...moveWeekLines(week, index));
  const whole = report.weeks.some((week) => week.start > moveWeek && week.partial === null);
  lines.push(whole ? "  AFTER: the whole weeks above are the reading" : `  AFTER: ${NOT_HELD}: no whole week has passed since the move (the first is the week of ${day(moveWeek + WEEK_MS)}, which ends ${day(moveWeek + 2 * WEEK_MS)})`);
  return lines;
}

function moveWeekLines(week: ReturnType<typeof aggregate>["weeks"][number], index: number): string[] {
  const entry = week.moves[index];
  const flag = week.partial === null ? "" : "  PARTIAL, not compared";
  if (entry.side === "move-week") return [`  ${day(week.start)}  MOVE WEEK: on neither side${flag}`];
  if (entry.cut === null) return [`  ${day(week.start)}  ${NOT_HELD}`];
  return [`  ${day(week.start)}  ${entry.side.toUpperCase()}${flag}${placedText(entry)}`, ...(entry.cut.rows === 0 ? ["      no merged row on this side this week: no figure"] : cutLines(entry.cut, "      "))];
}

const placedText = (entry: ReturnType<typeof aggregate>["weeks"][number]["moves"][number]) => (entry.placed === null ? "" : ` placed by paths: ${entry.placed.package} on the package, MIXED ${entry.placed.mixed} (on neither side), other ${entry.placed.other}, paths not read ${entry.placed.unread}.`);

export function byRepoLines(week: ReturnType<typeof aggregate>["weeks"][number]) {
  if (week.byRepo.length === 0) return ["  BY REPOSITORY: no merged row this week, so no figure"];
  return ["  BY REPOSITORY (the repository of each row's last merged pull request):", ...week.byRepo.flatMap((cut) => [`    ${cut.repo}`, ...cutLines(cut, "      ")])];
}

function cutLines(cut: Cut, pad: string) {
  const rowsLine = `rows ${cut.rows} (no turn in the store: ${cut.noTurns}; dollars a floor: ${cut.floors})  dollars p50 ${dollars(cut.dollars.p50)}  p90 ${dollars(cut.dollars.p90)} (n=${cut.dollars.n})  tokens p50 ${count(cut.tokens.p50)}  p90 ${count(cut.tokens.p90)} (n=${cut.tokens.n})`;
  return [`${pad}${rowsLine}`, `${pad}${firstTurnText(cut)}`, `${pad}${toolReadText(cut)}`];
}

function firstTurnText(cut: Cut) {
  const { firstTurn } = cut;
  if (firstTurn.n === 0) return `FIRST-TURN SIZE: ${NOT_HELD} (no first turn of a worker or reviewer session of these rows is in the store)`;
  return `FIRST-TURN SIZE: p50 ${count(firstTurn.p50)}  p90 ${count(firstTurn.p90)} tokens  (n=${firstTurn.n} first turns)`;
}

function toolReadText(cut: Cut) {
  const read = cut.toolRead;
  if (read.rows === 0) return `TOOL-READ TOKENS: ${NOT_HELD} (${read.notHeldRows} of these rows' turns were stored before the reader; they are read again when their transcripts are)`;
  const floor = read.floorRows > 0 ? ">= " : "";
  const parts = `Read ${count(read.byTool.Read)}, Grep ${count(read.byTool.Grep)}, Glob ${count(read.byTool.Glob)}, mixed ${count(read.mixed)}`;
  const why = read.floorRows > 0 ? `; a FLOOR: ${read.floorRows} rows have a turn stored before the reader or not derivable (${read.notDerivableTurns} turns not derivable; ${read.notHeldRows} rows have no turn with the figure)` : "";
  return `TOOL-READ TOKENS: ${floor}${count(read.total)} = ${floor}${percent(read.share)} of the tokens of the turns of ${read.rows} rows that have it (${parts}); per row p50 ${count(read.perRow.p50)}  p90 ${count(read.perRow.p90)}${why}`;
}

export function wakeLines(week: ReturnType<typeof aggregate>["weeks"][number]) {
  if (week.wakes === null) return ["  wakes: wakes-per-row was not run for this week, so the counts are not compared"];
  return [`  wakes against wakes-per-row: ${week.wakes.agree} of ${week.wakes.rows} rows agree`,
    ...groupByReason(week.wakes.differ)];
}

/**
 * The week's turns by the tracker of their row. The identity is printed, not left for the reader to add up: product + org + unclassified + UNMEASURED + UNPLACED + overhead is every
 * turn of the week, and the standing seats are INSIDE overhead (their own line, not a term of the sum).
 */
export function trackerLines(week: ReturnType<typeof aggregate>["weeks"][number]) {
  const { spend, mergedBy } = week;
  const line = (name: string, tally: Tally, mergedRows: number) => `    ${name.padEnd(14)} ${String(mergedRows).padStart(5)} merged rows  ${String(tally.turns).padStart(5)} turns  ${dollars(tally.dollars, { floor: tally.unpriced > 0 })}, ${count(tally.tokens)} tokens`;
  const standing = spend.overhead.standingSeats;
  return [
    "  by tracker (a merged row's Region; a turn whose rows are of both trackers, or whose row's Region is not read, is UNCLASSIFIED):",
    line("product", spend.byTracker.product, mergedBy.product), line("org", spend.byTracker.org, mergedBy.org), line("unclassified", spend.byTracker.unclassified, mergedBy.unclassified),
    `    standing seats, not attributed: ${standing.turns} turns, ${dollars(standing.dollars, { floor: standing.unpriced > 0 })}, ${count(standing.tokens)} tokens (no-row turns of a standing lead, inside overhead; split by no ratio)`,
    `    every turn of the week = product + org + unclassified + UNMEASURED + UNPLACED + overhead (${spend.turns} turns)`,
  ];
}

/** Consecutive COMPLETE weeks only: a partial week is printed and never compared (a week the store holds half of would read as a saving). */
export function compareWeeks(weeks: ReturnType<typeof aggregate>["weeks"]) {
  const complete = weeks.filter((week) => week.partial === null);
  return complete.slice(1).map((week, index) => {
    const before = complete[index];
    const delta = (a: number | null, b: number | null) => (a === null || b === null ? null : b - a);
    return {
      from: before.start, to: week.start,
      p50Dollars: delta(before.perRow.dollars.p50, week.perRow.dollars.p50), p90Dollars: delta(before.perRow.dollars.p90, week.perRow.dollars.p90),
      overheadShare: delta(before.spend.overhead.share.dollars, week.spend.overhead.share.dollars), repeatDollars: week.repeats.total.dollars - before.repeats.total.dollars,
      cacheReadShare: delta(before.spend.cacheRead.share, week.spend.cacheRead.share),
    };
  });
}

/**
 * The report. `readings` is wakes-per-row's `measure` result for each week by its start (`null` for a week it was not run for).
 * `moves` are the packages that left the primary repository (`MOVES`, each with its closing time) and `pullPaths` the paths each pull request of the primary repository changed, by `<repo>#<number>`.
 * `openRows` are the rows GitHub says are open at the reading (`null` when not asked: none is then called open). `unreadRows` are the merged rows whose GitHub events the run did not get to: a week holding one is PARTIAL.
 * `trackerOf` is each merged row's tracker by its Region, as the run read it (`null` when the run did not read Regions: every row is then UNCLASSIFIED and no week is marked for it). A merged row
 * missing from a map that was read is a Region the run did not get to: its week is PARTIAL.
 */
export function aggregate({ events: stored, pulls, rowRepo, now, since, held, readings = new Map(), unreadable = [], unreadRows = [], openRows = null, moves = [], pullPaths = new Map(), trackerOf = null }: {
        events: TraceEvent[]; pulls: PullRequest[]; rowRepo: string; now: number; since: number; held: { from: number | null; basis: string; };
        readings?: Map<number, RowReading[]>; unreadable?: string[]; unreadRows?: number[]; openRows?: number[] | null; moves?: Move[]; pullPaths?: Map<string, string[]>;
        trackerOf?: Map<number, TrackerClass> | null;
    }) {
  const events = repriceEvents(stored); // every dollar below, the waterfalls' included, is at PRICES now and not at the price the turn was stored with (#3638)
  const keys = { rowRepo, org: rowRepo.split("/")[0], prRows: prRowsOf(pulls, rowRepo) };
  const { turns, placed, byRow, turnsOf, firstWindows } = indexes({ events, keys });
  const everyMerge = mergedRows(pulls, { from: -Infinity, to: Infinity }, rowRepo);
  const context: WeekContext = {
    events, keys, turns, placed, byRow, turnsOf, everyMerge, cutHeld: { turnsOfRow: turnsOf.row, firstWindows },
    claims: claimsOf(events), unreadSet: new Set(unreadRows), wakeCounts: storeWakeCounts({ events, keys, pulls }),
    traceEvents: events.filter((event) => event.kind !== "gh_call"), now, held, readings, unreadable, trackerOf, moves, pullPaths,
  };
  const weeks = [];
  for (let start = weekStart(since); start <= weekStart(now); start += WEEK_MS) weeks.push(weekReport(start, context));
  return { weeks, ...unmerged({ byRow, merged: everyMerge, openRows }), held, since: weekStart(since), now, moves };
}

function weekReport(start: number, context: WeekContext) {
  const merged = context.everyMerge.filter((entry) => entry.mergedAt >= start && entry.mergedAt < start + WEEK_MS);
  const rows = merged.map((entry) => rowFigures(entry, context)).sort((a, b) => a.row - b.row);
  const classes = repeatClasses({ events: context.events, turns: context.turns, keys: context.keys, at: start, claimed: new Set(), turnsOf: context.turnsOf });
  return {
    start, end: start + WEEK_MS, ...completenessOf(merged, start, context), rows, perRow: perRowSpread(rows), mergedBy: mergedByTracker(merged, context.trackerOf),
    ...phaseFigures({ merged, rows }, context),
    spend: spendFigures(spendOf(context.placed.filter((entry) => inWeek(entry.turn, start)), context.trackerOf ?? new Map()), context.unreadable), repeats: { classes, total: repeatTotal(classes) },
    wakes: compareWakes({ merged, readings: context.readings.get(start) ?? null, wakeCounts: context.wakeCounts, claims: context.claims, heldFrom: context.held.from }),
    byRepo: byRepository(rows, context.cutHeld), moves: context.moves.map((move) => moveOfWeek({ move, start, rows, merged, rowRepo: context.keys.rowRepo, pullPaths: context.pullPaths, held: context.cutHeld })),
  };
}

function completenessOf(merged: MergedRow[], start: number, { unreadSet, trackerOf, now, held }: WeekContext) {
  const githubUnread = merged.filter((entry) => unreadSet.has(entry.row)).length;
  const regionsUnread = trackerOf === null ? 0 : merged.filter((entry) => !trackerOf.has(entry.row)).length;
  return { githubUnread, partial: partialReason({ start, now, held, unread: githubUnread, regionsUnread }) };
}

function phaseFigures({ merged, rows }: { merged: MergedRow[]; rows: ReturnType<typeof rowFigures>[]; }, { traceEvents, now }: WeekContext) {
  const waterfalls = new Map(merged.map((entry) => [entry.row, waterfall({ events: eventsForRow(traceEvents, { rows: [entry.row], prs: entry.pulls }), now })]));
  const drawn = [...waterfalls.values()].filter((wf) => wf.start !== null);
  return {
    dearest: dearest(rows).map((row) => ({ ...row, phase: dearestPhase((waterfalls.get(row.row) as Waterfall)) })),
    phases: { ...phaseShares(drawn), noRecord: merged.length - drawn.length },
  };
}

/**
 * One move's reading of one week. `side` is `before`, `move-week` (the week that holds the move: on neither side), `after`, or `not held` when the move's time was not read.
 */
function moveOfWeek({ move, start, rows, merged, rowRepo, pullPaths, held }: { move: Move; start: number; rows: ReturnType<typeof rowFigures>[]; merged: MergedRow[]; rowRepo: string; pullPaths: Map<string, string[]>; held: Parameters<typeof cutFigures>[1]; }) {
  const base = { name: move.name, row: move.row, at: move.at };
  if (move.at === null) return { ...base, side: ("not held" as const), cut: null, placed: null };
  const moveWeek = weekStart(move.at);
  if (start === moveWeek) return { ...base, side: ("move-week" as const), cut: null, placed: null };
  if (start > moveWeek) return { ...base, side: ("after" as const), cut: cutFigures(rows.filter((row) => row.repo === move.repo), held), placed: null };
  const placed = { package: 0, mixed: 0, other: 0, unread: 0 };
  const sorted = merged.filter((candidate) => candidate.repo === rowRepo).map((entry) => ({ row: entry.row, where: placement(entry, { move, pullPaths }) }));
  for (const { where } of sorted) placed[where] += 1;
  const ownRows = new Set(sorted.filter(({ where }) => where === "package").map(({ row }) => row));
  return { ...base, side: ("before" as const), cut: cutFigures(rows.filter((row) => ownRows.has(row.row)), held), placed };
}

/** The Monday 00:00 UTC of the week holding `ms`. */
export function weekStart(ms: number) {
  const day = Math.floor(ms / MS_PER_DAY);
  return (day - ((day + THURSDAY) % DAYS_PER_WEEK)) * MS_PER_DAY;
}

export const day = (ms: number) => new Date(ms).toISOString().slice(0, "YYYY-MM-DD".length);

function compareWakes({ merged, readings, wakeCounts, claims, heldFrom }: {
        merged: MergedRow[]; readings: RowReading[] | null; wakeCounts: Map<number, number>; claims: Map<number, number>;
        heldFrom: number | null;
    }) {
  if (readings === null) return null;
  const differ = merged.flatMap(({ row }) => wakeDifferences(row, { readings, wakeCounts, claims, heldFrom }));
  return { rows: merged.length, agree: merged.length - differ.length, differ };
}

function wakeDifferences(row: number, { readings, wakeCounts, claims, heldFrom }: { readings: RowReading[]; wakeCounts: Map<number, number>; claims: Map<number, number>; heldFrom: number | null; }): WakeDifference[] {
  const reading = readings.find((candidate) => candidate.row === row);
  const store = wakeCounts.get(row) ?? 0;
  if (reading?.measured && reading.wakes === store) return [];
  return [{ row, store, wakesPerRow: reading?.measured ? reading.wakes : null, reason: whyDifferent({ reading, claimedAt: claims.get(row) ?? null, heldFrom, store }) }];
}

/** Every class for one week, the whole-turn ones before the input-side ones: the ORDER is the definition of who claims a turn. */
function repeatClasses(context: Repeat) {
  return [redelivered(context), rereviews(context), requeues(context), compactions(context), preambles(context), ciReruns(context), deferredWaits()];
}

const deferredWaits = (): RepeatClass => ({ id: "deferred", label: "deferred waits", count: 0, dollars: DEFERRAL_LOG_HELD ? 0 : NOT_HELD, floor: false, tokens: 0 });

function redelivered({ events, turnsOf, at, claimed, keys }: Repeat) {
  const repeats = repeatsOf(events, at, keys);
  const { causes, parts } = causesOf(repeats, turnsOf.wake, claimed);
  const whole = (Object.fromEntries(CHANGES.map((change) => [change, totalOf(parts.map((own) => own[change]))])) as Record<typeof CHANGES[number], Part>);
  return { ...classOf({ id: "redelivered", label: "re-delivered orders", count: repeats.length }, sumPriced(CHANGES.map((change) => whole[change].priced))), causes, split: splitOf(whole) };
}

/** The several parts as one: their repeats and their priced turns, added. */
const totalOf = (parts: Part[]): Part => ({ count: parts.reduce((sum, part) => sum + part.count, 0), priced: sumPriced(parts.map((part) => part.priced)) });

/**
 * The repeats by gate cause (the wake's own `cause`). A repeat whose key carries `@deferred` is the same order re-sent after a deferral, and is its own row: a deferral retry and a wake that was
 * delivered anyway are different defects. Dollars are priced once per turn through the shared `claimed`, so the rows add up to the class; the dearest cause is first (the chairman's order is in dollars), repeats beside it.
 * Each cause's repeats are split after a change / unchanged / unexplained (`changeOf`), and the three parts are priced apart and added for the cause, so the split adds up to the cause by construction.
 */
function causesOf(repeats: ReturnType<typeof repeatsOf>, turnsOfWake: Repeat["turnsOf"]["wake"], claimed: Set<string>): { causes: RedeliveredCause[]; parts: Record<typeof CHANGES[number], Part>[]; } {
  const groups: Map<string, typeof repeats> = new Map();
  for (const repeat of repeats) {
    const group = `${repeat.wake.cause ?? "unknown"}\t${String(repeat.wake.causeKey).includes(DEFERRED_MARK)}`;
    groups.set(group, [...(groups.get(group) ?? []), repeat]);
  }
  const entries = [...groups].map(([group, members]) => {
    const [cause, deferred] = group.split("\t");
    const parts = partsOf(members, turnsOfWake, claimed);
    const priced = sumPriced(CHANGES.map((change) => parts[change].priced));
    const money = classOf({ id: group, label: cause, count: members.length }, priced);
    return { parts, row: ({
      cause, deferred: deferred === "true", count: members.length, keys: new Set(members.map(({ key }) => key)).size, medianGapMs: nearestRank(members.map(({ gapMs }) => gapMs), FIRST_RANK_PERCENT),
      dollars: money.dollars, floor: money.floor, tokens: money.tokens, unpriced: priced.unpriced, split: splitOf(parts) } as RedeliveredCause) };
  });
  const worth = (row: RedeliveredCause) => (typeof row.dollars === "number" ? row.dollars : -1); // a cause with no derivable dollars sorts after every priced one, never as a free one
  entries.sort((a, b) => worth(b.row) - worth(a.row) || b.row.count - a.row.count || b.row.tokens - a.row.tokens || a.row.cause.localeCompare(b.row.cause) || Number(a.row.deferred) - Number(b.row.deferred));
  return { causes: entries.map(({ row }) => row), parts: entries.map(({ parts }) => parts) };
}

/** The three parts of a cause's repeats, each priced once, so they add up to the cause. */
const partsOf = (members: ReturnType<typeof repeatsOf>, turnsOfWake: Repeat["turnsOf"]["wake"], claimed: Set<string>) => (Object.fromEntries(CHANGES.map((change) => {
  const own = members.filter((member) => member.change === change);
  return [change, { count: own.length, priced: priceOnce(own.flatMap(({ wake }) => turnsOfWake.get(wake.id) ?? []), claimed, "whole") }];
})) as Record<typeof CHANGES[number], Part>);

/**
 * The wakes of the week that repeat an order their session already had, each with its ledger key, the time since that key was last delivered (in this week or before it) and
 * whether the order's subject changed in between.
 * `at` is the week's start.
 */
function repeatsOf(events: TraceEvent[], at: number, keys: Keys) {
  const record = githubRecord(events, keys);
  const lastDelivered: Map<string, number> = new Map();
  const repeats: { wake: TraceEvent; key: string; gapMs: number; change: typeof CHANGES[number]; }[] = [];
  for (const wake of events.filter((event) => event.kind === "wake" && event.causeKey).sort((a, b) => a.at - b.at)) {
    const again = noteDelivery(wake, lastDelivered);
    if (again && inWeek(wake, at)) repeats.push({ wake, ...again, change: changeOf({ wake, gapMs: again.gapMs }, record, keys) });
  }
  return repeats;
}

/** The ledger key of `wake` and the time since `lastDelivered` had that key (`null` for its first delivery); `wake` is noted there as its last. */
function noteDelivery(wake: TraceEvent, lastDelivered: Map<string, number>) {
  const key = `${wake.session}\t${String(wake.causeKey).split(DEFERRED_MARK)[0]}`;
  const before = lastDelivered.get(key);
  lastDelivered.set(key, wake.at);
  return before === undefined ? null : { key, gapMs: wake.at - before };
}

/**
 * Whether the order's subject changed between the previous delivery of its key and this repeat, from the store's GITHUB record alone. The subject is the one THE KEY names (not the
 * session's name: a worker's row is the store's attribution, not the order's), so a key that names none is `unexplained`, like a subject the store holds no GitHub event for: with no
 * record, "nothing changed" is not a finding. A change is in (previous delivery, this one]; one at the previous delivery's own instant is what that delivery answered.
 */
function changeOf({ wake, gapMs }: { wake: TraceEvent; gapMs: number; }, record: Map<string, TraceEvent[]>, keys: Keys): typeof CHANGES[number] {
  const key = String(wake.causeKey);
  const held = subjectKeys({ ...subjectOf(key), ...subjectsOf(key) }, keys).flatMap((subject) => record.get(subject) ?? []);
  if (held.length === 0) return "unexplained";
  const head = HEAD_OF_KEY.exec(key.split(DEFERRED_MARK)[0])?.[1];
  const movedAway = (event: TraceEvent) => head !== undefined && event.kind === "head_moved" && typeof event.headSha === "string" && !event.headSha.startsWith(head);
  const isAfterChange = held.some((event) => event.at > wake.at - gapMs && event.at <= wake.at && (CHANGE_KINDS.has(event.kind) || movedAway(event)));
  return isAfterChange ? "afterChange" : "unchanged";
}

const splitOf = (parts: Record<typeof CHANGES[number], Part>): Split => (Object.fromEntries(CHANGES.map((change) => [change, figuresOf(parts[change])])) as Split);

const figuresOf = ({ count, priced }: Part): Share => ({ count, dollars: dollarsOf(priced), floor: priced.floor, tokens: priced.tokens, unpriced: priced.unpriced });

function rereviews({ events, turns, keys, at, claimed }: Repeat) {
  const pulls = [...byPullRequest(events, "reviewed", keys)].map(([key, reviews]) => ({ key, reviews, later: reviews.slice(1).filter((review) => inWeek(review, at)) }));
  const count = total(pulls.map(({ later }) => later.length));
  const between = pulls.filter(({ later }) => later.length > 0).flatMap((pull) => turnsBetweenReviews(pull, { turns, keys, at }));
  return classOf({ id: "rereview", label: "re-reviews", count }, priceOnce(between, claimed, "whole"));
}

export const count = (value: number | null) => (value === null ? "n/a" : Math.round(value).toLocaleString("en-US"));

function requeues({ events, keys, at, claimed, turnsOf }: Repeat) {
  const exits = byPullRequest(events, "removed_from_merge_queue", keys);
  const again = [...byPullRequest(events, "added_to_merge_queue", keys)].flatMap(([key, entries]) => entries.flatMap((entry, index) => (index === 0 || !inWeek(entry, at) ? [] : [{ key, entry, previous: entries[index - 1] }])));
  const between = again.flatMap((requeue) => turnsSinceQueueExit(requeue, { exits, keys, turnsOfRow: turnsOf.row }));
  return classOf({ id: "requeue", label: "re-queues", count: again.length }, priceOnce(between, claimed, "whole"));
}

function compactions({ events, turnsOf, at, claimed }: Repeat): RepeatClass {
  const made = events.filter((event) => event.kind === "compaction" && inWeek(event, at));
  const after = made.flatMap((event) => (turnsOf.session.get(event.session) ?? []).filter((turn) => !turn.sidechain && turn.at > event.at).slice(0, 1));
  const summaries = summaryCalls(made);
  const money = classOf({ id: "compaction", label: "compactions (re-read of the window after each, and the summary call)", count: made.length }, sumPriced([priceOnce(after, claimed, "input"), summaries.priced]));
  return { ...money, floor: money.floor || summaries.unmeasured > 0, unmeasured: summaries.unmeasured };
}

const sumPriced = (tallies: ReturnType<typeof priceOnce>[]): ReturnType<typeof priceOnce> => tallies.reduce((sum, one) => ({ dollars: sum.dollars + one.dollars, tokens: sum.tokens + one.tokens, floor: sum.floor || one.floor, priced: sum.priced + one.priced, unpriced: sum.unpriced + one.unpriced }),
  { dollars: 0, tokens: 0, floor: false, priced: 0, unpriced: 0 });

/**
 * The compactions' own summary calls (agent-org#478): priced from the usage the store holds for each, counted `unmeasured` where it holds none. A call is not a turn, so it never
 * touches `claimed`; a measured one with no price is unpriced (a floor), never 0.
 */
function summaryCalls(made: TraceEvent[]) {
  const priced: Priced = { dollars: 0, tokens: 0, floor: false, priced: 0, unpriced: 0 };
  const measured = made.filter((event) => event.tokens);
  for (const event of measured) addTokensAndCost(priced, allTokens((event.tokens as Tokens)), costOf(event.model, (event.tokens as Tokens)));
  return { priced, unmeasured: made.length - measured.length };
}

function preambles({ events, turnsOf, at, claimed }: Repeat) {
  const bySession: Map<string, TraceEvent[]> = new Map();
  for (const wake of events.filter((event) => event.kind === "wake").sort((a, b) => a.at - b.at)) bySession.set(wake.session, [...(bySession.get(wake.session) ?? []), wake]);
  const later = [...bySession.values()].flatMap((wakes) => wakes.slice(1)).filter((wake) => inWeek(wake, at));
  const first = later.flatMap((wake) => (turnsOf.wake.get(wake.id) ?? []).filter((turn) => !turn.sidechain).slice(0, 1));
  return classOf({ id: "preamble", label: "preamble reloads at each wake after the first", count: later.length }, priceOnce(first, claimed, "input"));
}

/** A class whose every turn is unpriced is NOT zero dollars: it is not derivable, and says how many turns it could not price. */
const classOf = (head: { id: string; label: string; count: number; }, priced: ReturnType<typeof priceOnce>): RepeatClass => ({ ...head, dollars: dollarsOf(priced), floor: priced.floor, tokens: priced.tokens, unpriced: priced.unpriced });

/** Every turn unpriced is NOT zero dollars: it is not derivable. */
const dollarsOf = (priced: ReturnType<typeof priceOnce>) => (priced.priced === 0 && priced.unpriced > 0 ? NOT_DERIVABLE : priced.dollars);

/** Price `turns` once each (a turn another class took is skipped), whole or by its input side. */
function priceOnce(turns: TraceEvent[], claimed: Set<string>, part: "whole" | "input") {
  const sum: Priced = { dollars: 0, tokens: 0, floor: false, priced: 0, unpriced: 0 };
  for (const turn of turns) {
    if (claimed.has(turn.id) || !turn.tokens) continue;
    claimAndPrice(turn, { claimed, part, sum });
  }
  return sum;
}

function claimAndPrice(turn: TraceEvent, { claimed, part, sum }: { claimed: Set<string>; part: "whole" | "input"; sum: Priced; }) {
  claimed.add(turn.id);
  const tokens = turn.tokens as Tokens;
  const cost = part === "whole" ? turn.costUsd ?? null : costOf(turn.model, { ...tokens, output: 0 });
  addTokensAndCost(sum, part === "whole" ? allTokens(tokens) : inputSide(tokens), cost);
}

function addTokensAndCost(accumulator: Priced, tokens: number, cost: number | null) {
  accumulator.tokens += tokens;
  if (typeof cost === "number") {
    accumulator.dollars += cost;
    accumulator.priced += 1;
  } else {
    accumulator.floor = true;
    accumulator.unpriced += 1;
  }
}

/**
 * Each phase's share of the rows' whole wall-clock and whole dollars. The denominators are the rows' OWN totals (their wall-clock from the first phase's start to the last one's end, and
 * the dollars of all their turns), not the sum of the phases, so the shares add up to the whole only if every moment and every turn is in exactly one phase, and a share that does not
 * sum to the whole THROWS: a printed table that leaves a part out would look complete.
 * `waterfalls` are only those with a phase record (`start` not null): a row with none has turns and no phases, and its turns would sit in `between`.
 */
export function phaseShares(waterfalls: Waterfall[]) {
  const wallClockMs = total(waterfalls.map((wf) => wf.whole.wallClockMs));
  const dollars = total(waterfalls.map((wf) => wf.spend.dollars));
  const shares = [...PHASES, BETWEEN].map((phase) => {
    const own = waterfalls.flatMap((wf) => countedPhases(wf).filter((one) => one.phase === phase));
    const exclusiveMs = total(own.map((one) => one.exclusiveMs));
    const spent = total(own.map((one) => one.spend.dollars));
    return { phase, exclusiveMs, wallShare: wallClockMs > 0 ? exclusiveMs / wallClockMs : null, dollars: spent, dollarShare: dollars > 0 ? spent / dollars : null, unpriced: total(own.map((one) => one.spend.unpriced)) };
  });
  for (const [name, key, whole] of ([["wall-clock", "wallShare", wallClockMs], ["dollars", "dollarShare", dollars]] as const)) {
    const added = total(shares.map((share) => share[key] ?? 0));
    if (whole > 0 && Math.abs(added - 1) > SUM_TOLERANCE) throw new Error(`the phase shares of ${name} add up to ${added}, not the whole: refusing to print a table that leaves a part out`);
  }
  return { rows: waterfalls.length, wallClockMs, dollars, unpriced: total(waterfalls.map((wf) => wf.spend.unpriced)), shares };
}

const total = (values: number[]) => values.reduce((sum, value) => sum + value, 0);

export const dollars = (value: number | null, { floor = false }: { floor?: boolean; } = {}) => (value === null ? "n/a" : `${floor ? ">= " : ""}$${value.toFixed(DOLLAR_DECIMALS)}`);

/** `unreadable` is the transcripts the ingest could not read: no turn of theirs is in the store, so they are listed, not folded in. */
function spendFigures(spend: ReturnType<typeof spendOf>, unreadable: string[]) {
  const standing = [...spend.standing].filter(([, own]) => own.turns > 0).sort(([a], [b]) => a.localeCompare(b));
  return {
    turns: spend.all.turns, dollars: spend.all.dollars, unpriced: spend.all.unpriced, tokens: spend.all.tokens,
    byTracker: spend.byTracker,
    overhead: { ...spend.overhead, share: shareOf(spend.overhead, spend.all), standingSeats: spend.standingSeats, otherNoRow: spend.otherOverhead, bySession: standing.map(([session, own]) => ({ session, ...own, onRows: own.onRows })) },
    unmeasured: { ...spend.unmeasured, unreadableTranscripts: unreadable },
    unplaced: spend.unplaced,
    unpricedCodex: { turns: spend.unpricedCodex.turns, tokens: spend.unpricedCodex.tokens },
    pricedCodex: { turns: spend.pricedCodex.turns, tokens: spend.pricedCodex.tokens, dollars: spend.pricedCodex.dollars },
    unpricedModels: [...spend.unpricedModels].sort(([a, x], [b, y]) => y - x || a.localeCompare(b)).slice(0, UNPRICED_LISTED),
    cacheRead: { share: spend.input.side > 0 ? spend.input.cacheRead / spend.input.side : null, cacheRead: spend.input.cacheRead, inputSide: spend.input.side },
  };
}

function spendOf(turns: Placed[], trackerOf: Map<number, TrackerClass>) {
  const spend = emptySpend();
  for (const entry of turns) addSpend(spend, entry, trackerOf);
  return spend;
}

function addSpend(accumulator: ReturnType<typeof emptySpend>, entry: Placed, trackerOf: Map<number, TrackerClass>) {
  addToTotals(accumulator, entry, trackerOf);
  addToSeats(accumulator, entry);
  addToPricing(accumulator, entry.turn);
}

/**
 * The phase whose turns cost most of the row, and the phase with the most wall-clock to itself. A waterfall with no phase record has none: its turns would all fall in `between`,
 * which would read as a finding about the row when it is only the absence of the row's GitHub history.
 */
export function dearestPhase(wf: Waterfall) {
  if (wf.start === null) return { costliest: null, longest: null };
  const parts = countedPhases(wf);
  const costly = [...parts].sort((a, b) => b.spend.dollars - a.spend.dollars)[0];
  const long = [...parts].sort((a, b) => b.exclusiveMs - a.exclusiveMs)[0];
  return {
    costliest: wf.spend.priced > 0 && costly ? { phase: costly.phase, dollars: costly.spend.dollars, share: costly.spend.dollars / wf.spend.dollars, floor: wf.spend.unpriced > 0 } : null,
    longest: wf.whole.wallClockMs > 0 && long ? { phase: long.phase, ms: long.exclusiveMs, share: long.exclusiveMs / wf.whole.wallClockMs } : null,
  };
}

/** The eight phases and `between`, in the order the report counts them. */
const countedPhases = (wf: Waterfall) => [...wf.phases, wf.between];

/** One line per reason, with the rows it explains and, for a row whose two counts are both known, what they were: a reason is stated once, however many rows share it. */
function groupByReason(differ: WakeDifference[]) {
  const groups: Map<string, WakeDifference[]> = new Map();
  for (const entry of differ) {
    const reason = entry.reason.replace(/\d+ wakes and wakes-per-row \d+$/, "N wakes and wakes-per-row M");
    groups.set(reason, [...(groups.get(reason) ?? []), entry]);
  }
  return [...groups].sort(([, a], [, b]) => b.length - a.length).map(([reason, entries]) => {
    const shown = entries.slice(0, DIFFERENCES_LISTED).map((entry) => `#${entry.row} (${entry.store} v ${entry.wakesPerRow ?? "n/a"})`).join(", ");
    return `    ${entries.length} rows -- ${reason}: ${shown}${entries.length > DIFFERENCES_LISTED ? `, and ${entries.length - DIFFERENCES_LISTED} more` : ""}`;
  });
}
