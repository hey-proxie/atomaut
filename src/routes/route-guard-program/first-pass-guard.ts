/**
 * ANOTHER TRACKER'S ROW IS A START AND NOT YET A RESULT. `row-agent-org-724` is a start like any other and is counted in the starts by route, but `readClosedRows` reads the first tracker's closed rows
 * only, so it is never joined to a first-pass result, and above all never to the first tracker's row of the same NUMBER. Each tier's reading says how many such rows it left out, so a rate over the
 * first tracker's rows is not read as a rate over every start.
 *
 * FIRST-PASS IS THE REPORT'S DEFINITION, NOT A NEW ONE: a pull request merged with no `CHANGES_REQUESTED` review (`pullOutcome` in `haiku-tier-report.ts`). The decision log carries no
 * `merged-first-pass` line (`recordRouteOutcome` has no caller), so it is read from the trace store's events, which is also where the report reads it.
 *
 * A TIER IS READABLE AT `minRows` MERGED ROWS (the report's `MIN_RATE_ROWS`, handed in so this reading does not import the report, which resolves the host's checkout on import) AND SO MUST
 * SONNET/HIGH BE, since the gap is between two rates. A tier that is not readable says so and files nothing. The gap is compared in integers, so "more than 5 points" is not decided by a float.
 *
 * THE GUARD NEVER EDITS A THRESHOLD (a threshold is a decision). It files ONE ledger incident per tier, and the ref names no day, so a standing breach is one line and the second day's reading of it
 * files nothing (`recordFailures` skips a (class, ref) pair it holds). The cost of that is deliberate: a breach fixed and returned is still the same line until someone clears it, the opposite choice
 * of `engineer-route.ts`'s per-day cost incident, because a gap that is read over a trailing window is the same gap tomorrow.
 *
 * DIRECTION: the four constants the row names are not all "raise". `MEDIUM_MAX_P_SUBSYSTEMS` is a CEILING (Sonnet/medium needs P(subsystems) BELOW it), so sending fewer rows to Sonnet/medium means
 * LOWERING it; the incident says which way each goes.
 */
import type { FailureEvent } from "../../failures/failure-ledger.types.ts";
import type { GapOf, GuardVerdict, LowerTier, RouteStart, RowResult, TierReading } from "../route-guard.types.ts";
import type { Route } from "./route-starts.ts";
import { ROUTES } from "./route-starts.ts";

export const BASELINE: Route = "sonnet/high";
const LOWER_TIERS: readonly LowerTier[] = Object.freeze(["haiku/high", "sonnet/medium"] as const);
/** A lower tier more than this many points under Sonnet/high's first-pass merge is a breach. */
export const ROUTE_FIRST_PASS_GAP_POINTS = 5;
/** The failure-ledger class key (an event kind, like `main-red`). */
export const ROUTE_FIRST_PASS_GAP = "route-first-pass-gap";
export const PERCENT = 100;

/** The ledger events: one per breaching tier, its ref naming the tier and what to change. No day in the ref, so a standing breach is one line. `verdicts` are the guard's verdicts. */
export function guardEvents(verdicts: readonly GuardVerdict[]): FailureEvent[] {
  return verdicts.filter((verdict) => verdict.state === "breach").map(({ route }) => ({ classKey: ROUTE_FIRST_PASS_GAP,
    ref: `${route} first-pass merge over ${ROUTE_FIRST_PASS_GAP_POINTS} points under ${BASELINE}` }));
}

/** THE GUARD: one verdict per lower tier. A tier (or the baseline) under `minRows` merged rows is not readable and decides nothing. `readings` are the tiers by route. */
export function guardVerdicts(readings: Record<Route, TierReading>, minRows: number): GuardVerdict[] {
  const baseline = readings[BASELINE];
  return LOWER_TIERS.map((route): GuardVerdict => {
    const tier = readings[route];
    if (!tier.readable) return { route, state: "not-readable", why: `${route} has ${tier.merged} merged rows, under ${minRows}` };
    if (!baseline.readable) return { route, state: "not-readable", why: `${BASELINE}, the baseline, has ${baseline.merged} merged rows, under ${minRows}` };
    const gap = gapOf(tier, baseline);
    return { route, state: gap.over ? "breach" : "ok", gapPoints: gap.points };
  });
}

/** The tier's gap under the baseline in points, exactly: `null` unless both are rates. `over` is whether it is MORE than {@link ROUTE_FIRST_PASS_GAP_POINTS}, decided on integers. The gap is `baseline.firstPass / baseline.merged - tier.firstPass / tier.merged`, over a common denominator; `tier` is the tier's reading and `baseline` Sonnet/high's. */
function gapOf(tier: TierReading, baseline: TierReading): GapOf {
  const numerator = baseline.firstPass * tier.merged - tier.firstPass * baseline.merged;
  const denominator = baseline.merged * tier.merged;
  return { points: (numerator * PERCENT) / denominator, over: numerator * PERCENT > ROUTE_FIRST_PASS_GAP_POINTS * denominator };
}

/** FIRST-PASS MERGE BY ROUTE: each of the first tracker's routed rows joined to its result by number. A row with no entry in `results` has not closed. Another tracker's row is counted apart and
 * never joined, so it cannot take the result of the first tracker's row of the same number. `routed` are the routed starts, `results` each closed row's outcome by number, and `minRows` is the report's floor for a readable rate. */
export function firstPassByRoute(routed: readonly RouteStart[], results: ReadonlyMap<number, RowResult>, minRows: number): Record<Route, TierReading> {
  const reading = (route: Route): TierReading => {
    const ofRoute = routed.filter((start) => start.route === route);
    const rows = ofRoute.filter((start) => start.tracker === undefined);
    const outcomes = rows.flatMap((start) => (results.has(start.row) ? [results.get(start.row) as RowResult] : []));
    const unresolved = outcomes.filter((outcome) => outcome.unresolved === true).length;
    const merged = outcomes.filter((outcome) => outcome.merged && outcome.unresolved !== true);
    return { route, routed: rows.length, otherTracker: ofRoute.length - rows.length, merged: merged.length, firstPass: merged.filter((outcome) => outcome.rejections === 0).length, unresolved,
      closedUnmerged: outcomes.length - merged.length - unresolved, open: rows.length - outcomes.length, readable: merged.length >= minRows };
  };
  return Object.fromEntries(ROUTES.map((route) => [route, reading(route)])) as Record<Route, TierReading>;
}
