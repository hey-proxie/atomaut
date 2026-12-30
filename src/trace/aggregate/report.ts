/** The aggregate report: the store's events read for each week, from its rows, spend, repeats, phases, wakes and moves, and the comparison of the complete weeks. */
import { mergedRows } from "../../readings/wakes-per-row.ts";
import { repriceEvents } from "../store/spend/reprice.ts";
import { eventsForRow } from "../store/subjects/events-for-row.ts";
import { waterfall } from "../waterfall/waterfall.ts";
import { WEEK_MS } from "./constants.ts";
import type { MergedRow, TrackerClass } from "./index.types.ts";
import { moveOfWeek } from "./moves.ts";
import { dearest, dearestPhase, phaseShares } from "./phases.ts";
import type { Waterfall } from "./phases.types.ts";
import { prRowsOf } from "./pull-keys.ts";
import { repeatClasses, repeatTotal } from "./repeats/repeat-classes.ts";
import type { AggregateOptions, PartialReasonOptions, PhaseInputs, ReadingInputs, UnmergedInput, WeekContext } from "./report.types.ts";
import { byRepository, claimsOf, perRowSpread, rowFigures } from "./row-figures.ts";
import { spendFigures, spendOf } from "./spend.ts";
import { isInWeek, weekStart } from "./tallies.ts";
import { indexes } from "./turn-index.ts";
import { compareWakes, storeWakeCounts } from "./wake-counts.ts";

/**
 * Consecutive COMPLETE weeks only: a partial week is printed and never compared (a week the store holds half of would read as a saving).
 * @param weeks the weeks of the report, in time order
 */
export function compareWeeks(weeks: ReturnType<typeof aggregate>["weeks"]) {
  const complete = weeks.filter((week) => week.partial === null);
  return complete.slice(1).map((week, index) => {
    const before = complete[index];
    return {
      from: before.start, to: week.start,
      p50Dollars: deltaOf(before.perRow.dollars.p50, week.perRow.dollars.p50), p90Dollars: deltaOf(before.perRow.dollars.p90, week.perRow.dollars.p90),
      overheadShare: deltaOf(before.spend.overhead.share.dollars, week.spend.overhead.share.dollars), repeatDollars: week.repeats.total.dollars - before.repeats.total.dollars,
      cacheReadShare: deltaOf(before.spend.cacheRead.share, week.spend.cacheRead.share),
    };
  });
}

function deltaOf(a: number | null, b: number | null) {
  return a === null || b === null ? null : b - a;
}

/**
 * The report. The module is pure: it opens no file and calls no `gh`, since `trace.ts` reads the store and the merged pull requests and hands them in, so the tests run on fixtures.
 * Every dollar, the waterfalls' included, is at the prices now and not at the price the turn was stored with.
 * `readings` is wakes-per-row's `measure` result for each week by its start (`null` for a week it was not run for).
 * `moves` are the packages that left the primary repository (`MOVES`, each with its closing time) and `pullPaths` the paths each pull request of the primary repository changed, by `<repo>#<number>`.
 * `openRows` are the rows GitHub says are open at the reading (left out when not asked: none is then called open). `unreadRows` are the merged rows whose GitHub events the run did not get to: a week holding one is PARTIAL.
 * `trackerOf` is each merged row's tracker by its Region, as the run read it (left out when the run did not read Regions: every row is then UNCLASSIFIED and no week is marked for it). A merged row
 * missing from a map that was read is a Region the run did not get to: its week is PARTIAL.
 * @param options the reading's inputs, as one object
 * @param options.events the store's events, bound here as `stored`, before they are repriced
 * @param options.pulls the pull requests the report reads
 * @param options.rowRepo the primary repository, `org/name`
 * @param options.now the time of the reading
 * @param options.since the first day to report
 * @param options.held the store's first transcript time and why it is known
 * @param options.readings wakes-per-row's readings by week start
 * @param options.unreadable the transcripts the ingest could not read
 * @param options.unreadRows the merged rows whose GitHub events were not read
 * @param options.openRows the rows GitHub says are open, or left out when not asked (then none is called open)
 * @param options.moves the packages that left the primary repository
 * @param options.pullPaths the changed paths of each pull request, by `<repo>#<number>`
 * @param options.trackerOf each merged row's tracker, or left out when the Regions were not read (every row is then UNCLASSIFIED)
 */
export function aggregate({ events: stored, pulls, rowRepo, now, since, held, readings = new Map(), unreadable = [], unreadRows = [], openRows, moves = [], pullPaths = new Map(), trackerOf }: AggregateOptions) {
  const context = readingContext({
    events: stored, pulls, rowRepo, now, held, readings, unreadable, unreadRows, trackerOf, moves, pullPaths,
  });
  const weeks = weeksOf(context, since);
  return { weeks, ...unmerged({ byRow: context.byRow, merged: context.everyMerge, openRows }), held, since: weekStart(since), now, moves };
}

function readingContext({ events: stored, pulls, rowRepo, now, held, readings, unreadable, unreadRows, trackerOf, moves, pullPaths }: ReadingInputs): WeekContext {
  const events = repriceEvents(stored);
  const keys = { rowRepo, org: rowRepo.split("/", 1)[0], prRows: prRowsOf(pulls, rowRepo) };
  const { turns, placed, byRow, turnsOf, firstWindows } = indexes({ events, keys });
  const everyMerge = mergedRows(pulls, { from: -Infinity, to: Infinity }, rowRepo);
  const context: WeekContext = {
    events, keys, turns, placed, byRow, turnsOf, everyMerge, cutHeld: { turnsOfRow: turnsOf.row, firstWindows },
    claims: claimsOf(events), unreadSet: new Set(unreadRows), wakeCounts: storeWakeCounts({ events, keys, pulls }),
    traceEvents: events.filter((event) => event.kind !== "gh_call"), now, held, readings, unreadable, trackerOf, moves, pullPaths,
  };
  return context;
}

function weeksOf(context: WeekContext, since: number) {
  const weeks = [];
  for (let start = weekStart(since); start <= weekStart(context.now); start += WEEK_MS) weeks.push(weekReport(start, context));
  return weeks;
}

function weekReport(start: number, context: WeekContext) {
  const merged = context.everyMerge.filter((entry) => entry.mergedAt >= start && entry.mergedAt < start + WEEK_MS);
  const rows = merged.map((entry) => rowFigures(entry, context)).toSorted((a, b) => a.row - b.row);
  const classes = repeatClasses({ events: context.events, turns: context.turns, keys: context.keys, at: start, claimed: new Set(), turnsOf: context.turnsOf });
  return {
    start, end: start + WEEK_MS, ...completenessOf(merged, start, context), rows, perRow: perRowSpread(rows), mergedBy: mergedByTracker(merged, context.trackerOf),
    ...phaseFigures({ merged, rows }, context),
    spend: spendFigures(spendOf(context.placed.filter((entry) => isInWeek(entry.turn, start)), context.trackerOf ?? new Map()), context.unreadable), repeats: { classes, total: repeatTotal(classes) },
    wakes: compareWakes({ merged, readings: context.readings.get(start) ?? null, wakeCounts: context.wakeCounts, claims: context.claims, heldFrom: context.held.from }),
    byRepo: byRepository(rows, context.cutHeld), moves: context.moves.map((move) => moveOfWeek({ move, start, rows, merged, rowRepo: context.keys.rowRepo, pullPaths: context.pullPaths, held: context.cutHeld })),
  };
}

function completenessOf(merged: MergedRow[], start: number, { unreadSet, trackerOf, now, held }: WeekContext) {
  const githubUnread = merged.filter((entry) => unreadSet.has(entry.row)).length;
  const regionsUnread = trackerOf === undefined ? 0 : merged.filter((entry) => !trackerOf.has(entry.row)).length;
  return { githubUnread, partial: partialReason({ start, now, held, unread: githubUnread, regionsUnread }) };
}

function mergedByTracker(merged: MergedRow[], trackerOf?: Map<number, TrackerClass>) {
  const mergedBy: Record<TrackerClass, number> = { product: 0, org: 0, unclassified: 0 };
  for (const entry of merged) mergedBy[trackerOf?.get(entry.row) ?? "unclassified"] += 1;
  return mergedBy;
}

function phaseFigures({ merged, rows }: PhaseInputs, { traceEvents, now }: WeekContext) {
  const waterfalls = new Map(merged.map((entry) => [entry.row, waterfall({ events: eventsForRow(traceEvents, { rows: [entry.row], prs: entry.pulls }), now })]));
  const drawn = waterfalls.values().filter((wf) => wf.start !== null).toArray();
  return {
    dearest: dearest(rows).map((row) => ({ ...row, phase: dearestPhase((waterfalls.get(row.row) as Waterfall)) })),
    phases: { ...phaseShares(drawn), noRecord: merged.length - drawn.length },
  };
}

/**
 * Why the week is partial, or `null` when the store holds all of it.
 * @param week the week and what the run read of it
 * @param week.start the Monday the week starts at, in milliseconds
 * @param week.now the time of the reading
 * @param week.held the store's first transcript time and why it is known
 * @param week.unread the merged rows of the week whose GitHub events were not read
 * @param week.regionsUnread the merged rows of the week whose Region was not read
 */
function partialReason({ start, now, held, unread, regionsUnread }: PartialReasonOptions): string | null {
  const reasons = [];
  if (start + WEEK_MS > now) reasons.push("the week is not over");
  if (unread > 0) reasons.push(`GitHub's events are not yet read for ${unread} of its merged rows (a second run continues; the claims, reviews, queue entries and CI runs of those rows are missing)`);
  if (regionsUnread > 0) reasons.push(`the Region of ${regionsUnread} of its merged rows is not read (their turns are UNCLASSIFIED, so the product and org split is not whole)`);
  if (held.from === null) reasons.push(`the store's window is unknown (${held.basis})`);
  else if (start < held.from) reasons.push(`the store holds transcripts only from ${new Date(held.from).toISOString()} (${held.basis})`);
  return reasons.length === 0 ? null : reasons.join("; ");
}

/**
 * Rows with turns and no merge IN THIS READING, split by what GitHub says of them: still open (`openRows`, read at the run), or not open and not merged in the window of this
 * reading (merged before it, or closed with no merge): their spend is real and in no average. With `openRows` unknown, none is called open.
 * @param input the rows with turns, the merged rows and the open rows
 * @param input.byRow each row's turns and spend
 * @param input.merged the merged rows of the reading
 * @param input.openRows the rows GitHub says are open, or left out when not asked
 */
export function unmerged({ byRow, merged, openRows }: UnmergedInput) {
  const done = new Set(merged.map((entry) => entry.row));
  const stillOpen = new Set(openRows);
  const listed = [...byRow].filter(([row]) => !done.has(row)).map(([row, tally]) => ({
    row, status: (stillOpen.has(row) ? "open" : "outside") as "open" | "outside", turns: tally.turns, tokens: tally.tokens,
    dollars: tally.priced > 0 ? tally.dollars : null, floor: tally.unpriced > 0,
  })).toSorted((a, b) => (b.dollars ?? -1) - (a.dollars ?? -1) || b.tokens - a.tokens || a.row - b.row);
  return { open: listed.filter((entry) => entry.status === "open"), outside: listed.filter((entry) => entry.status === "outside"), openKnown: openRows !== undefined };
}
