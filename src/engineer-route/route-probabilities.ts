/**
 * The provider's probabilities read as numbers: P(yes) of each yes/no question, the sum of a score distribution up to a level, and the wording a missing reading is printed with.
 */
import type { Answer } from "../decisions/decision-provider.types.ts";
import type { Readings } from "./route-shapes.types.ts";

/** A sum of probabilities is rounded to this many places, so a row that is exactly 0.6 by the arithmetic is not 0.5999999999999999 by the machine's. */
export const PROBABILITY_PLACES = 6;

/**
 * P(score <= `level`): the sum of the distribution's levels 1 to `level`, which is what a row split across ADJACENT levels is worth to a tier that takes both.
 * @param distribution P(level) for each score level, keyed by the level
 * @param level the highest level counted
 */
export function scoreAtMost(distribution: Readonly<Record<string, number>>, level: number): number {
  const total = Object.entries(distribution).filter(([at]) => Number(at) <= level).reduce((sum, [, p]) => sum + p, 0);
  return Number(total.toFixed(PROBABILITY_PLACES));
}

/**
 * P(yes), or `null` when no distribution was read. A distribution that does not name `yes` is a probability of zero: the provider put nothing there.
 * @param answer the provider's answer to one question
 * @param answer.probabilities its distribution, when one was read
 */
const pYes = ({ probabilities }: Answer): number | null => (probabilities === undefined ? null : probabilities.yes ?? 0);

/**
 * The probabilities the route reads, taken from the provider's answers.
 * @param answers the provider's answers, by question
 */
export function readingsOf(answers: Record<string, Answer>): Readings {
  return { mechanical: pYes(answers.mechanical), subsystems: pYes(answers.subsystems), debugging: pYes(answers.debugging), score: answers.score.probabilities ?? null };
}

/**
 * Why a question has no distribution: the reason it was malformed, or, for an answer that was well formed and carried none, that.
 * @param answer an answer that has no distribution
 */
export const whyUnread = (answer: Answer): string => (answer.confidence === undefined ? answer.reason ?? "no reason" : "the answer carried no readable probabilities");

export const showProbability = (p: number): string => p.toFixed(3);
