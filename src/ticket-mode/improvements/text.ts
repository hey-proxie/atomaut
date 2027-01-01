/** The words of `atomaut improve rank` and `list` (HEY-642). PURE. */
import { ESTIMATE } from "../scorecard/definitions.ts";
import { waitsUntil } from "./ledger.ts";
import type { Attempt } from "./ledger.types.ts";
import type { Measure, RankedProblem, Ranking } from "./rank.types.ts";

const DAY_MS = 86_400_000;

const MEASURE_WORDS: Readonly<Record<Measure, string>> = {
  minutes: `Impact: the median human minutes of a ticket with the problem less the median without it, an estimate ${ESTIMATE}.`,
  rounds: "Impact: extra review rounds, the median of a ticket with the problem less the median without it. Human minutes are not known for every problem here, so none is ranked by them.",
};

const day = (at: number): string => new Date(at).toISOString().slice(0, 10);

const round = (value: number): number => Math.round(value * 100) / 100;

/** The most tickets one problem's line names. */
const SHOWN_TICKETS = 10;

function named(tickets: readonly string[]): string {
  const more = tickets.length - SHOWN_TICKETS;
  return `${tickets.slice(0, SHOWN_TICKETS).join(", ")}${more > 0 ? ` and ${more} more` : ""}`;
}

/** A difference with its sign, or `unknown`, never 0 for what is not known. */
function signed(value: number | null, unit: string, before = ""): string {
  if (value === null) return "unknown";
  return `${value < 0 ? "-" : "+"}${before}${round(Math.abs(value))}${unit}`;
}

function problemLines(problem: RankedProblem, index: number, until: number | null): string[] {
  const { fingerprint, label, tickets, atLeast, score, deltas, shares } = problem;
  const count = `${atLeast === true ? "at least " : ""}${tickets.length}`;
  return [
    `${index + 1}. ${fingerprint}: ${label}`,
    `   score ${score === null ? "unknown" : round(score)}, ${count} tickets: ${named(tickets)}`,
    `   human minutes ${signed(deltas.minutes, "")}, review rounds ${signed(deltas.rounds, "")}, cost ${signed(deltas.dollars, "", "$")}${deltas.pricedOnly === true ? " (priced spend only)" : ""}`,
    ...shares.map((other) => `   shares ${other.tickets} tickets with ${other.fingerprint}`),
    ...(until === null ? [] : [`   tried without a gain: not again before ${day(until)}`]),
  ];
}

/** The ranking in words, with what the ledger's `attempts` make wait at the end of its window, and what was not read. */
export function rankText(ranking: Ranking, attempts: readonly Attempt[], notRead: readonly string[]): string {
  const { since, until, measure, ranked, notRanked, unattributed } = ranking;
  const found = ranked.length === 0
    ? ["No repeated problem in the period."]
    : [MEASURE_WORDS[measure], ...ranked.flatMap((problem, index) => problemLines(problem, index, waitsUntil(attempts, problem.fingerprint, until)))];
  return [
    `Repeated problems, ${day(since)} to ${day(until)}. These are associations, not causes.`,
    // First, since a list made without a source is not the whole of it.
    ...notRead,
    ...found,
    ...(notRanked.length === 0 ? [] : ["Not ranked:", ...notRanked.map(({ fingerprint, tickets, why }) => `  ${fingerprint}, ${tickets} tickets: ${why}`)]),
    ...(unattributed === 0 ? [] : [`${unattributed} send-backs are of pull requests no ticket on record opened.`]),
  ].join("\n");
}

function attemptLine({ id, at, fingerprint, mode, end }: Attempt): string {
  const ended = end === null ? "interrupted" : `${end.verdict}${end.reason === undefined ? "" : ` (${end.reason})`}`;
  const cost = end === null || end.costUsd === null ? "unknown" : `$${round(end.costUsd)}`;
  return `${id}  ${day(at)}  ${fingerprint}  ${mode}  ${ended}  cost ${cost}`;
}

/** Every attempt on record, the newest last. */
export const listText = (attempts: readonly Attempt[]): string => (attempts.length === 0 ? "No attempt on record." : attempts.map(attemptLine).join("\n"));

export const periodMs = (days: number): number => days * DAY_MS;
