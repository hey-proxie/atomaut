/**
 * The repeated problems of a period, ranked by frequency and impact (HEY-642). A problem is a reviewer's send-back reason or a daily lesson. The figures are associations, not causes. PURE.
 */
import { compareCodeUnits } from "../../lib/code-unit-order.ts";
import { median } from "../../ticket-eval/statistics.ts";
import { DAYS_KEPT } from "../retro-figures/record.ts";
import { LESSON_RUNS_MAX } from "../retro/lessons-store.ts";
import { activeMs } from "../scorecard/human-time.ts";
import type { TicketFacts } from "../scorecard/scorecard.types.ts";
import type { Deltas, Measure, NotRanked, Problem, RankedProblem, RankInput, Ranking } from "./rank.types.ts";

/** The fewest different tickets that make a problem repeated. */
export const MIN_TICKETS = 3;

const MINUTE_MS = 60_000;
const DAY_MS = 86_400_000;

/** The send-back reasons that name no cause, and what is said of each. */
const NAMES_NO_CAUSE: Readonly<Record<string, string>> = { other: "the reviewer's reason names no cause", "no-reason": "the review gave no reason" };

type TicketFigure = (ticket: TicketFacts) => number | null;

/** The problems of `input`, those in {@link MIN_TICKETS} tickets or more ranked, the rest listed with why not. */
export function rankingOf(input: RankInput): Ranking {
  const { problems, unattributed } = problemsOf(input);
  const notRanked: NotRanked[] = [];
  const repeated: Problem[] = [];
  for (const problem of problems) {
    const why = whyNotRanked(problem);
    if (why === null) repeated.push(problem);
    else notRanked.push({ fingerprint: problem.fingerprint, label: problem.label, tickets: problem.tickets.length, why });
  }
  const measured = repeated.map((problem) => ({ ...problem, deltas: deltasOf(problem, input) }));
  const measure: Measure = measured.every(({ deltas }) => deltas.minutes !== null) ? "minutes" : "rounds";
  const ranked = measured.map((problem): RankedProblem => ({ ...problem, score: scoreOf(problem.tickets.length, problem.deltas[measure]), shares: sharesOf(problem, repeated) }));
  return { since: input.since, until: input.until, measure, ranked: ranked.toSorted(byScore), notRanked: notRanked.toSorted((one, two) => compareCodeUnits(one.fingerprint, two.fingerprint)), unattributed };
}

function whyNotRanked({ fingerprint, tickets }: Problem): string | null {
  const reason = fingerprint.startsWith("send-back:") ? fingerprint.slice("send-back:".length) : "";
  if (Object.hasOwn(NAMES_NO_CAUSE, reason)) return NAMES_NO_CAUSE[reason];
  return tickets.length < MIN_TICKETS ? `in fewer than ${MIN_TICKETS} tickets` : null;
}

/** Every problem in the window with its tickets: a send-back by when it was posted, a lesson by when the runs it cites began. */
function problemsOf({ sendBacks, lessons, ticketByPull, since, until }: RankInput): Readonly<{ problems: Problem[]; unattributed: number }> {
  const isWithin = (at: number): boolean => at >= since && at < until;
  const sent = sendBacks.filter(({ kind, at }) => kind !== "held" && isWithin(at));
  const named = sent.flatMap(({ url, reason = "no-reason" }) => {
    const ticket = ticketByPull.get(url);
    return ticket === undefined ? [] : [{ reason, ticket }];
  });
  const byReason = Map.groupBy(named, ({ reason }) => reason).entries().map(([reason, each]): Problem =>
    ({ fingerprint: `send-back:${reason}`, label: `sent back: ${reason}`, tickets: distinct(each.map(({ ticket }) => ticket)) })).toArray();
  const byLesson = lessons.map(({ repository, id, text, runs }): Problem => ({
    // A lesson's id is numbered within one repository's retro, so the repository is part of it.
    fingerprint: `lesson:${repository}:${id}`, label: text,
    tickets: distinct(runs.filter((run) => isWithin(startOf(run))).map((run) => run.slice(0, run.lastIndexOf("@")))),
    // A lesson keeps only its newest runs, so a full one may have had more tickets.
    ...(runs.length >= LESSON_RUNS_MAX && { atLeast: true }),
  }));
  return { problems: [...byReason, ...byLesson.filter(({ tickets }) => tickets.length > 0)], unattributed: sent.length - named.length };
}

/** When the run `<key>@<ms>` began. */
const startOf = (run: string): number => Number(run.slice(run.lastIndexOf("@") + 1));

const distinct = (keys: readonly string[]): string[] => [...new Set(keys)].toSorted(compareCodeUnits);

/** What the tickets with `problem` cost over those without it. A ticket whose figure is not known is on neither side. */
function deltasOf(problem: Problem, { tickets, personSince, until }: RankInput): Deltas {
  const had = new Set(problem.tickets);
  const delta = (figure: TicketFigure): number | null => {
    const of = (isWith: boolean): number[] => tickets.filter(({ ticket }) => had.has(ticket) === isWith).flatMap((ticket) => figure(ticket) ?? []);
    const withIt = median(of(true));
    const without = median(of(false));
    return withIt === null || without === null ? null : withIt - without;
  };
  // The record drops what is older than it keeps, so a ticket that began before that may have lost acts.
  const from = personSince === undefined ? undefined : Math.max(personSince, until - DAYS_KEPT * DAY_MS);
  const dollars = delta(dollarsOf);
  const isPricedOnly = dollars !== null && tickets.some(({ spends }) => spends.some(({ isFloor }) => isFloor));
  return { minutes: delta(minutesOf(from)), rounds: delta(roundsOf), dollars, ...(isPricedOnly && { pricedOnly: true }) };
}

/** The estimated human minutes of a ticket, known only when the record holds what people did from `from`, no later than its first day. */
const minutesOf = (from: number | undefined): TicketFigure => ({ firstAt, acts }) =>
  (from === undefined || firstAt < from ? null : activeMs(acts) / MINUTE_MS);

const roundsOf: TicketFigure = ({ reviews }) => (reviews.length === 0 ? null : reviews.length);

/** What a ticket spent of what could be priced, not known when none of it could. */
const dollarsOf: TicketFigure = ({ spends }) => {
  const priced = spends.filter(({ isPriced }) => isPriced);
  return priced.length === 0 ? null : priced.reduce((sum, { dollars }) => sum + dollars, 0);
};

const scoreOf = (frequency: number, impact: number | null): number | null => (impact === null ? null : frequency * Math.max(0, impact));

function sharesOf(problem: Problem, all: readonly Problem[]): RankedProblem["shares"] {
  const had = new Set(problem.tickets);
  return all.filter(({ fingerprint }) => fingerprint !== problem.fingerprint)
    .map((other) => ({ fingerprint: other.fingerprint, tickets: other.tickets.filter((ticket) => had.has(ticket)).length }))
    .filter(({ tickets }) => tickets > 0);
}

/** The highest score first and an unknown one last; then the more frequent, then by name. */
const byScore = (one: RankedProblem, two: RankedProblem): number =>
  (two.score ?? -1) - (one.score ?? -1) || two.tickets.length - one.tickets.length || compareCodeUnits(one.fingerprint, two.fingerprint);
