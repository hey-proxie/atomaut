/**
 * The repeated problems of a period, ranked by frequency and impact (HEY-642). A problem is a reviewer's send-back reason, a daily lesson, or a reason several places of finished tickets share (HEY-656). The figures are associations, not causes. PURE.
 */
import { compareCodeUnits } from "../../lib/code-unit-order.ts";
import { median } from "../../ticket-eval/statistics.ts";
import { LESSON_RUNS_MAX } from "../retro/lessons-store.ts";
import { DAY_MS, DAYS_KEPT } from "../retro-figures/record.ts";
import { activeMs } from "../scorecard/human-time.ts";
import type { Deltas, Measure, Measured, NotRanked, Problem, Problems, RankedProblem, Ranking, RankInput, RepositoryLesson, TicketFigure } from "./rank.types.ts";

/** The fewest different tickets that make a problem repeated. */
export const MIN_TICKETS = 3;

const MINUTE_MS = 60_000;

/** The send-back reasons that name no cause, and what is said of each. */
const NAMES_NO_CAUSE: Readonly<Record<string, string>> = { other: "the reviewer's reason names no cause", "no-reason": "the review gave no reason" };

/** The problems of `input`, those in {@link MIN_TICKETS} tickets or more ranked, the rest listed with why not. */
export function rankingOf(input: RankInput): Ranking {
  const { problems, unattributed } = problemsOf(input);
  const repeated = problems.filter((problem) => whyNotRanked(problem) === null);
  const measured = repeated.map((problem): Measured => ({ ...problem, deltas: deltasOf(problem, input) }));
  const measure: Measure = measured.every(({ deltas }) => deltas.minutes !== null) ? "minutes" : "rounds";
  const ranked = measured.map((problem): RankedProblem => ({ ...problem, score: scoreOf(problem.tickets.length, problem.deltas[measure]), shares: sharesOf(problem, repeated) }));
  return { since: input.since, until: input.until, measure, ranked: ranked.toSorted(byScore), notRanked: notRankedOf(problems), unattributed };
}

/** Each of `problems` that is not ranked, with why, by name. */
function notRankedOf(problems: readonly Problem[]): NotRanked[] {
  const listed: NotRanked[] = [];
  for (const problem of problems) {
    const why = whyNotRanked(problem);
    if (why !== null) listed.push({ fingerprint: problem.fingerprint, label: problem.label, tickets: problem.tickets.length, why });
  }
  return listed.toSorted((one, two) => compareCodeUnits(one.fingerprint, two.fingerprint));
}

function whyNotRanked({ fingerprint, tickets }: Problem): string | null {
  const reason = fingerprint.startsWith("send-back:") ? fingerprint.slice("send-back:".length) : "";
  if (Object.hasOwn(NAMES_NO_CAUSE, reason)) return NAMES_NO_CAUSE[reason];
  return tickets.length < MIN_TICKETS ? `in fewer than ${MIN_TICKETS} tickets` : null;
}

/** Every problem of `input`'s window with its tickets. */
function problemsOf(input: RankInput): Problems {
  const sent = input.sendBacks.filter(({ kind, at }) => kind !== "held" && isWithin(at, input));
  const named = sent.filter(({ url }) => input.ticketByPull.has(url)).map(({ url, reason = "no-reason" }) => ({ reason, ticket: input.ticketByPull.get(url) as string }));
  const byReason = Map.groupBy(named, ({ reason }) => reason).entries().map(([reason, each]): Problem =>
    ({ fingerprint: `send-back:${reason}`, label: `sent back: ${reason}`, tickets: distinct(each.map(({ ticket }) => ticket)) })).toArray();
  const byLesson = input.lessons.map((lesson) => lessonProblem(lesson, input)).filter(({ tickets }) => tickets.length > 0);
  return { problems: [...byReason, ...byLesson, ...(input.causes ?? [])], unattributed: sent.length - named.length };
}

/** Whether `at` is in the window of `input`. */
const isWithin = (at: number, input: RankInput): boolean => at >= input.since && at < input.until;

/**
 * The problem `lesson` names, with the tickets of the runs it cites that began in the window of `input`. A lesson's id is numbered within one repository's retro, so the repository is part of
 * its name. It keeps only its newest runs, so one that is full may have had more tickets.
 */
function lessonProblem(lesson: RepositoryLesson, input: RankInput): Problem {
  const { repository, id, text, runs } = lesson;
  const tickets = distinct(runs.filter((run) => isWithin(startOf(run), input)).map((run) => run.slice(0, run.lastIndexOf("@"))));
  return { fingerprint: `lesson:${repository}:${id}`, label: text, tickets, ...(runs.length >= LESSON_RUNS_MAX && { atLeast: true }) };
}

/** When the run `<key>@<ms>`, `run`, began. */
const startOf = (run: string): number => Number(run.slice(run.lastIndexOf("@") + 1));

const distinct = (keys: readonly string[]): string[] => [...new Set(keys)].toSorted(compareCodeUnits);

/** What the tickets with `problem` cost over those of `input` without it. */
function deltasOf(problem: Problem, input: RankInput): Deltas {
  const had = new Set(problem.tickets);
  const delta = (figure: TicketFigure): number | null => differenceOf(figure, input, had);
  const dollars = delta(dollarsOf);
  const isPricedOnly = dollars !== null && input.tickets.some(({ spends }) => spends.some(({ isFloor }) => isFloor));
  return { minutes: delta(minutesOf(minutesKnownFrom(input))), rounds: delta(roundsOf), dollars, ...(isPricedOnly && { pricedOnly: true }) };
}

/** The median `figure` of the tickets of `input` that `had` names less that of the others. A ticket whose figure is not known is on neither side. */
function differenceOf(figure: TicketFigure, input: RankInput, had: ReadonlySet<string>): number | null {
  const withIt: number[] = [];
  const without: number[] = [];
  for (const ticket of input.tickets) {
    const value = figure(ticket);
    if (value !== null) (had.has(ticket.ticket) ? withIt : without).push(value);
  }
  const one = median(withIt);
  const other = median(without);
  return one === null || other === null ? null : one - other;
}

/** From when a ticket's acts are all on record: the record of people began at `personSince`, and at `until` has dropped what is older than it keeps. */
const minutesKnownFrom = ({ personSince, until }: RankInput): number | undefined =>
  (personSince === undefined ? undefined : Math.max(personSince, until - DAYS_KEPT * DAY_MS));

/** The estimated human minutes of a ticket, known only when the record holds what people did from `from`, no later than its first day. */
const minutesOf = (from: number | undefined): TicketFigure => ({ firstAt, acts }) =>
  (from === undefined || firstAt < from ? null : activeMs(acts) / MINUTE_MS);

const roundsOf: TicketFigure = (ticket) => (ticket.reviews.length === 0 ? null : ticket.reviews.length);

/** What a `ticket` spent of what could be priced, not known when none of it could. */
const dollarsOf: TicketFigure = (ticket) => {
  const priced = ticket.spends.filter(({ isPriced }) => isPriced);
  return priced.length === 0 ? null : priced.reduce((sum, { dollars }) => sum + dollars, 0);
};

const scoreOf = (frequency: number, impact: number | null): number | null => (impact === null ? null : frequency * Math.max(0, impact));

function sharesOf(problem: Problem, all: readonly Problem[]): RankedProblem["shares"] {
  const had = new Set(problem.tickets);
  return all.filter(({ fingerprint }) => fingerprint !== problem.fingerprint)
    .map((other) => ({ fingerprint: other.fingerprint, tickets: other.tickets.filter((ticket) => had.has(ticket)).length }))
    .filter(({ tickets }) => tickets > 0);
}

/** `one` before `two` for the higher score, an unknown one last; then the more frequent, then by name. */
const byScore = (one: RankedProblem, two: RankedProblem): number =>
  (two.score ?? -1) - (one.score ?? -1) || two.tickets.length - one.tickets.length || compareCodeUnits(one.fingerprint, two.fingerprint);
