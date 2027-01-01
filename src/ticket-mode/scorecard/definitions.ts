/**
 * The figures of the scorecard (HEY-636) and what each counts. PURE.
 *
 * The unit is a TICKET, by key: its runs, rounds, retries and pull requests are added up under it.
 * A ticket SUCCEEDED when at least one of its pull requests merged, none is still open, and no further plan step or run of it is queued or live. It is dated at its last merge. A run that ends `checked` with no pull request had NOTHING TO BUILD and is no success.
 * A ticket queued or retried after a merge is REOPENED: it stops being a success until it merges again.
 */
import { firstPassOf } from "../outcomes/rollup.ts";
import type { Window } from "../retro-figures/figures.types.ts";
import type { FigureDefinition, LeftOut, Measured, Period, PerTicket, TicketFacts } from "./scorecard.types.ts";

const DAY_MS = 86_400_000;

export const NO_PERSON_EVENTS = "the board does not yet keep what a person did";
export const NO_FOLLOW_UP = "merged pull requests are not yet read for what they revert or were caused by";
export const NO_SUCCESS = "no successful ticket in the period";

const isWithin = (at: number, { since, until }: Window): boolean => at >= since && at < until;

const successes = ({ window, tickets }: Period): TicketFacts[] => tickets.filter(({ standing }) => standing.kind === "success" && isWithin(standing.at, window));

const keysOf = (tickets: readonly TicketFacts[]): string[] => tickets.map(({ ticket }) => ticket);

/** The line of `count` left out for `why`, or none for 0. PURE. */
const leftOutFor = (why: string, count: number): LeftOut[] => (count === 0 ? [] : [{ why, count }]);

const ratio = (numerator: number, denominator: number): number | null => (denominator === 0 ? null : numerator / denominator);

/** A figure that nothing yet records, for the reason `why`. PURE. */
const unrecorded = (why: string): FigureDefinition["measure"] => () => ({ value: null, numerator: null, denominator: null, leftOut: [], unknown: why });

/** A count of the `counted` tickets out of `of`. PURE. */
const countOf = (counted: readonly TicketFacts[], of: readonly TicketFacts[]): Measured =>
  ({ value: counted.length, numerator: counted.length, denominator: of.length, leftOut: [], tickets: keysOf(counted) });

function perDay(period: Period): Measured {
  const done = successes(period);
  const days = (period.window.until - period.window.since) / DAY_MS;
  const unsure = period.tickets.filter(({ standing }) => standing.kind === "unknown" && isWithin(standing.at, period.window));
  return { value: done.length / days, numerator: done.length, denominator: days, leftOut: leftOutFor("the state of a pull request is not known", unsure.length), tickets: keysOf(done) };
}

const firstPass = (period: Period): Measured => overReviewed(period, ({ reviews }) => (firstPassOf({ reviews }) === true ? 1 : 0));

const reviewRounds = (period: Period): Measured => overReviewed(period, ({ reviews }) => reviews.length);

/** Over the successful tickets of `period` with a review on record, those `counted` gives, as a number each. PURE. */
function overReviewed(period: Period, counted: PerTicket): Measured {
  const done = successes(period);
  const reviewed = done.filter(({ reviews }) => reviews.length > 0);
  const numerator = reviewed.reduce((sum, ticket) => sum + counted(ticket), 0);
  const unknown = reviewed.length === 0 ? { unknown: done.length === 0 ? NO_SUCCESS : "no successful ticket has a review on record" } : {};
  return { value: ratio(numerator, reviewed.length), numerator, denominator: reviewed.length, leftOut: leftOutFor("no review on record", done.length - reviewed.length), tickets: keysOf(reviewed.filter((ticket) => counted(ticket) > 0)), ...unknown };
}

/** All that was spent in `period`, on failed and abandoned tickets too, over its successful tickets. PURE. */
function costPerSuccess(period: Period): Measured {
  const done = successes(period);
  const spends = period.tickets.flatMap((ticket) => ticket.spends).filter(({ at }) => isWithin(at, period.window));
  const dollars = spends.reduce((sum, spend) => sum + spend.dollars, 0);
  const unrecordedRounds = done.filter((ticket) => ticket.spends.length === 0).length;
  const measured = { numerator: dollars, denominator: done.length, leftOut: leftOutFor("no round on record", unrecordedRounds), tickets: keysOf(done) };
  if (done.length === 0) return { ...measured, value: null, unknown: NO_SUCCESS };
  if (spends.every((spend) => !spend.isPriced)) return { ...measured, value: null, numerator: null, unknown: "no tokens of the period could be read and priced" };
  const isFloor = unrecordedRounds > 0 || spends.some((spend) => spend.isFloor);
  return { ...measured, value: dollars / done.length, ...(isFloor && { atLeast: true as const }) };
}

/** The time tickets waited on another ticket or on its files in `period`, added over tickets; the denominator is the tickets that waited. PURE. */
function blockedByAgents(period: Period): Measured {
  const waited = period.tickets.map((ticket) => ({ ticket, ms: blockedMs(ticket, period.window) })).filter(({ ms }) => ms > 0);
  const total = waited.reduce((sum, { ms }) => sum + ms, 0);
  const unended = period.tickets.flatMap(({ blocked }) => blocked).filter(({ from, to }) => from === null && isWithin(to, period.window));
  return { value: total, numerator: total, denominator: waited.length, leftOut: leftOutFor("waits with no end on record", unended.length), tickets: waited.map(({ ticket }) => ticket.ticket) };
}

/** How much of `window` the `blocked` waits of one ticket cover, counted once where they lie over each other. PURE. */
function blockedMs({ blocked }: TicketFacts, window: Window): number {
  const ended = blocked.filter(({ from }) => from !== null);
  const spans = ended.map(({ from, to }) => ({ from: Math.max(Number(from), window.since), to: Math.min(to, window.until) })).toSorted((one, two) => one.from - two.from);
  let total = 0;
  let reached = window.since;
  for (const { from, to } of spans) {
    total += Math.max(0, to - Math.max(from, reached));
    reached = Math.max(reached, to);
  }
  return total;
}

function reopened({ window, tickets }: Period): Measured {
  return countOf(tickets.filter(({ reopenedAt }) => reopenedAt.some((at) => isWithin(at, window))), tickets.filter(({ mergedAt }) => mergedAt.some((at) => at < window.until)));
}

function nothingToBuild({ window, tickets }: Period): Measured {
  const ended = tickets.filter(({ spends }) => spends.some(({ at }) => isWithin(at, window)));
  return countOf(tickets.filter(({ standing }) => standing.kind === "nothing" && isWithin(standing.at, window)), ended);
}

const SUCCESS_NEEDS = ["record", "queue"];

/** The figures, in the order the answer lists them. */
export const DEFINITIONS: readonly FigureDefinition[] = [
  { name: "successful tickets per day", unit: "tickets per day", needs: SUCCESS_NEEDS, covers: ["record"], measure: perDay },
  { name: "first-pass approval", unit: "share", needs: [...SUCCESS_NEEDS, "outcomes"], covers: ["record", "outcomes"], measure: firstPass },
  { name: "completed without a person", unit: "share", needs: [], covers: [], measure: unrecorded(NO_PERSON_EVENTS) },
  { name: "active human minutes per successful ticket", unit: "minutes per ticket", needs: [], covers: [], measure: unrecorded(NO_PERSON_EVENTS) },
  { name: "time waiting for a reply", unit: "ms", needs: [], covers: [], measure: unrecorded(NO_PERSON_EVENTS) },
  { name: "cost per successful ticket", unit: "usd per ticket", needs: [...SUCCESS_NEEDS, "outcomes", "prices"], covers: ["record", "outcomes"], needsEveryMerge: true, measure: costPerSuccess },
  { name: "review rounds per successful ticket", unit: "rounds per ticket", needs: [...SUCCESS_NEEDS, "outcomes"], covers: ["record", "outcomes"], measure: reviewRounds },
  { name: "escaped defects", unit: "count", needs: [], covers: [], measure: unrecorded(NO_FOLLOW_UP) },
  { name: "rollbacks", unit: "count", needs: [], covers: [], measure: unrecorded(NO_FOLLOW_UP) },
  { name: "time blocked by other agents", unit: "ms", needs: ["record", "waitDays"], covers: ["record", "waitDays"], measure: blockedByAgents },
  { name: "repeated escalations", unit: "count", needs: [], covers: [], measure: unrecorded(NO_PERSON_EVENTS) },
  { name: "tickets reopened", unit: "tickets", needs: ["record"], covers: ["record"], measure: reopened },
  { name: "tickets with nothing to build", unit: "tickets", needs: ["outcomes"], covers: ["outcomes"], measure: nothingToBuild },
];
