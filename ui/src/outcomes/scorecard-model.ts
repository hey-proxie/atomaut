/**
 * What the Scorecard section of the Outcomes page (HEY-636) asks for and says. PURE: the component only draws it, and the words of a figure are the ones `atomaut retro` prints.
 */
import { momentOf } from "../../../src/ticket-mode/outcomes/moment.ts";
import { DEFAULT_DAYS, MAX_DAYS } from "../../../src/ticket-mode/retro-figures/reach.ts";
import { behindWords, valueWords } from "../../../src/ticket-mode/scorecard/text.ts";
import type { Measure, Scorecard, ScorecardFigure, Unit } from "../api/types.ts";
import type { Exact, ScorecardAsked, ScorecardRow } from "./scorecard-model.types.ts";

const DAY_MS = 86_400_000;

/** The repository picker's choice for the whole board. */
export const ALL_REPOSITORIES = "";

/**
 * The read for the page's own period at `now`. A page with no period asks for none, which is the last seven days. A period longer than `retro` allows is cut to its longest.
 * @param search the page's search string, with its leading `?`
 * @param now the current moment, in ms
 */
export function scorecardAsk(search: string, now: number): ScorecardAsked {
  const asked = new URLSearchParams(search);
  const from = namedMoment(asked.get("from"));
  const to = namedMoment(asked.get("to"));
  return from === null && to === null ? { query: "", isShortened: false } : askedPeriod(from, to, now);
}

/** The read for a period from `from` to `to`, either null for one the page does not name, cut to what `retro` reaches at `now`. */
function askedPeriod(from: number | null, to: number | null, now: number): ScorecardAsked {
  const end = to ?? now;
  const begin = from ?? end - DEFAULT_DAYS * DAY_MS;
  const until = Math.min(end, now);
  const since = Math.max(begin, now - MAX_DAYS * DAY_MS, until - MAX_DAYS * DAY_MS);
  const isShortened = since > begin;
  if (until > since) return { query: `?${new URLSearchParams({ since: String(since), until: String(until) })}`, isShortened };
  return { query: null, why: begin >= now ? "This period has not begun." : `The scorecard reaches ${MAX_DAYS} days back, and this period ends before that.` };
}

/**
 * A time of the page's query, or null for one it does not name as the page's own read takes it.
 * @param value the parameter as typed, or null
 */
function namedMoment(value: string | null): number | null {
  const moment = momentOf(value ?? "");
  return Number.isNaN(moment) ? null : moment;
}

/**
 * The figures of the repository chosen, or of the whole board for {@link ALL_REPOSITORIES} and for one the answer does not hold.
 * @param scorecard the scorecard the instance answered with
 * @param repository the repository chosen
 */
export const figuresFor = (scorecard: Scorecard, repository: string): readonly ScorecardFigure[] =>
  scorecard.repositories.find((each) => each.repository === repository)?.figures ?? scorecard.figures;

/**
 * Whether the figures say that no ticket finished in the period: a count of 0 that is no floor and leaves no ticket out. An unknown count says nothing.
 * @param figures the figures shown
 */
export const isNoneFinished = (figures: readonly ScorecardFigure[]): boolean =>
  figures.some(({ unit, numerator, atLeast, leftOut }) => unit === "tickets per day" && numerator === 0 && atLeast !== true && leftOut.length === 0);

/**
 * A figure as its row.
 * @param figure the figure to word
 */
export function rowOf(figure: ScorecardFigure): ScorecardRow {
  const { name, unit, value, unknown, estimate, leftOut } = figure;
  const isEstimate = estimate !== undefined && value !== null;
  const notes = [
    ...(unknown === undefined ? [] : [unknown]),
    ...(isEstimate ? [estimate] : []),
    ...leftOut.map(({ why, count }) => `${count} left out: ${why}`),
  ];
  return { name, value: valueWords(figure, unit), isEstimate, outOf: behindWords(figure) ?? "unknown", change: changeText(figure), notes };
}

/**
 * How a figure moved from the period before. No difference is given between two figures of which one is a floor, since the floor may be any amount short.
 * @param figure the figure, with the one of the period before
 */
function changeText(figure: ScorecardFigure): string {
  const { unit, before } = figure;
  if (before === null) return "no figure for the period before";
  const was = `before: ${valueWords(before, unit)}`;
  const difference = differenceOf(figure, before);
  if (difference === null) return was;
  return `${differenceText(difference, unit)} (${was})`;
}

/**
 * `now` less `before`, or null where either is unknown or a floor.
 * @param now the measure of the period
 * @param before the measure of the period before
 */
const differenceOf = (now: Measure, before: Measure): number | null =>
  (isExact(now) && isExact(before) ? now.value - before.value : null);

/** Whether a `measure` is a value, and no floor under one. */
const isExact = (measure: Measure): measure is Exact => measure.value !== null && measure.atLeast !== true;

/**
 * A difference in the figure's own unit, with its sign: points for a share.
 * @param difference what the figure moved by
 * @param unit what the figure counts in
 */
function differenceText(difference: number, unit: Unit): string {
  const words = sizeWords(Math.abs(difference), unit);
  if (words === sizeWords(0, unit)) return "no change";
  return `${difference > 0 ? "+" : "−"}${words}`;
}

const sizeWords = (size: number, unit: Unit): string =>
  (unit === "share" ? `${Math.round(size * 100)} points` : valueWords({ value: size, numerator: null, denominator: null, leftOut: [] }, unit));
