/** The words of the scorecard (HEY-636), for the command and the MCP's tool. PURE. */
import type { Measure, Scorecard, ScorecardFigure, Unit } from "./scorecard.types.ts";
import type { BehindWords, ValueWords } from "./text.types.ts";

const HEAD = "Scorecard (a floor reads \"at least\"; a figure that cannot be known reads \"unknown\"):";

const round = (value: number): number => Math.round(value * 100) / 100;

const VALUE_WORDS: Readonly<Record<Unit, ValueWords>> = {
  "tickets per day": (value) => String(round(value)),
  share: (value) => `${Math.round(value * 100)}%`,
  "usd per ticket": (value) => `$${round(value)}`,
  "rounds per ticket": (value) => String(round(value)),
  ms: (value) => `${round(value / 3_600_000)} h`,
  "minutes per ticket": (value) => `${round(value)} min`,
  tickets: String,
  count: String,
};

/** The numerator and denominator of a figure in words. PURE. */
const BEHIND: Readonly<Record<Unit, BehindWords>> = {
  "tickets per day": (numerator, denominator) => `${numerator} in ${round(denominator)} days`,
  share: (numerator, denominator) => `${numerator} of ${denominator}`,
  "usd per ticket": (numerator, denominator) => `$${round(numerator)} over ${denominator} successful`,
  "rounds per ticket": (numerator, denominator) => `${numerator} over ${denominator}`,
  ms: (_numerator, denominator) => `${denominator} tickets waited`,
  "minutes per ticket": (numerator, denominator) => `${round(numerator)} min over ${denominator}`,
  tickets: (numerator, denominator) => `${numerator} of ${denominator}`,
  count: (numerator, denominator) => `${numerator} of ${denominator}`,
};

/** The scorecard in words: every figure of the board, then for each repository those that have a value. None for no `scorecard`. PURE. */
export function scorecardLines(scorecard: Scorecard | undefined): string[] {
  if (scorecard === undefined) return [];
  const repositories = scorecard.repositories.flatMap(({ repository, figures }) => [`Scorecard, ${repository}:`, ...figures.filter(({ value }) => value !== null).map(figureLine)]);
  return [HEAD, ...scorecard.figures.map(figureLine), ...repositories];
}

/** What a figure counts, its `numerator` out of its `denominator` as its `unit` words them, or null where either is not known. PURE. */
export const behindWords = ({ unit, numerator, denominator }: ScorecardFigure): string | null =>
  (numerator === null || denominator === null ? null : BEHIND[unit](numerator, denominator));

function figureLine(figure: ScorecardFigure): string {
  const { name, unit, leftOut, unknown, before } = figure;
  const why = unknown === undefined ? "" : `: ${unknown}`;
  const counted = behindWords(figure);
  const behind = counted === null ? "" : ` (${counted})`;
  const was = before === null ? "" : `, was ${valueWords(before, unit)}`;
  const estimate = figure.estimate === undefined || figure.value === null ? "" : `, an estimate ${figure.estimate}`;
  const left = leftOut.map(({ why: reason, count }) => `, ${count} left out: ${reason}`).join("");
  return `  ${name}: ${valueWords(figure, unit)}${why}${behind}${estimate}${was}${left}`;
}

/** The `value` of a measure in `unit`, "at least" it where `atLeast` says it is a floor. PURE. */
export function valueWords({ value, atLeast }: Measure, unit: Unit): string {
  if (value === null) return "unknown";
  return atLeast === true ? `at least ${VALUE_WORDS[unit](value)}` : VALUE_WORDS[unit](value);
}
