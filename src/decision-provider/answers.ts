/** What a question is answered with: the provider's reply checked and held to its floor, or the question's own fallback. PURE. */
import type { Answer, AnswerCall, Decision, Question, RawAnswer, ReadAnswer, SettleCall } from "../decisions/decision-provider.types.ts";
import type { DecisionUse } from "./decision-uses.ts";

/** A `score` has this many levels, level 1 first; the API reads them by position from zero and answers on that scale. */
export const SCORE_LEVELS = 5;
const MIN_SCORE = 1;
const MAX_SCORE = MIN_SCORE + SCORE_LEVELS - 1;

export const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

const fallbacks = (questions: Readonly<Record<string, Question>>, reason: string): Record<string, Answer> =>
  Object.fromEntries(Object.entries(questions).map(([name, q]) => [name, { value: q.fallback, fellBack: true, reason }]));

/**
 * Every answer is the fallback and nobody was asked.
 *
 * @param use the routing being decided
 * @param questions the questions, each answered by its fallback
 * @param reason why nobody was asked
 */
export const unasked = (use: DecisionUse, questions: Readonly<Record<string, Question>>, reason: string): Decision =>
  ({ use, via: "none", fellBack: true, reason, answers: fallbacks(questions, reason) });

/** A rounded distribution may sum a little over 1 and no more: more is not a distribution, and an inflated probability is the one error that lowers a route wrongly. */
const PROBABILITY_SLACK = 0.05;

export function answered({ use, questions, raw, floorDefault, floors }: AnswerCall): Decision {
  const answers = Object.fromEntries(Object.entries(questions).map(([name, q]) => [name, settle({ question: q, raw: raw[name], calibrated: floors.get(`${use}.${name}`), floorDefault })]));
  const all = Object.values(answers);
  const isFellBack = all.some((a) => a.fellBack);
  if (all.every((a) => a.confidence === undefined)) return { use, via: "none", fellBack: isFellBack, reason: all[0]?.reason, answers };
  return { use, via: "jev", fellBack: isFellBack, answers };
}

/**
 * The floor is a default: a caller may decide on the probabilities instead, so every answer keeps them even when the floor replaced its value. One floor on confidence asks
 * p >= 0.5 + floor / 2 of a binary choice, so model-routing thresholds the probabilities by what a wrong answer costs instead.
 * `calibrated` is the question's floor from the calibration file, when it has one; a question's own `minConfidence` still beats it, and the host's `floorDefault` is the last word.
 *
 * @param seams the question, the provider's reply for it, its calibrated floor and the host's floor
 * @param seams.question the question being answered
 * @param seams.raw the provider's reply for this question, not yet checked
 * @param seams.calibrated the question's calibrated floor, or undefined when it has none
 * @param seams.floorDefault the host's floor, used when the question has none of its own
 */
function settle({ question, raw, calibrated, floorDefault }: SettleCall): Answer {
  const read = readAnswer(question, raw);
  if (read === undefined) return { value: question.fallback, fellBack: true, reason: `the API's answer was not ${question.type === "choice" ? "a choice" : "a score from 1 to 5"} with a confidence` };
  const floor = question.minConfidence ?? calibrated ?? floorDefault;
  const kept = read.probabilities === undefined ? {} : { probabilities: read.probabilities };
  if (read.confidence < floor) return { value: question.fallback, confidence: read.confidence, ...kept, fellBack: true, asked: read.value, reason: `${read.value} at ${read.confidence}, under the floor ${floor}` };
  return { value: read.value, confidence: read.confidence, ...kept, fellBack: false };
}

/**
 * The provider's reading of one answer, or `undefined` when it is not a value this question allows with a confidence from 0 to 1. A score comes back ZERO-BASED and FRACTIONAL (the
 * level's position, `0.04` for level 0), so it is ROUNDED to the nearest level and moved onto the 1..5 scale the callers use; one that rounds outside the levels is malformed.
 *
 * @param question the question the reply answers
 * @param raw the provider's reply for this question, not yet checked
 */
function readAnswer(question: Question, raw: unknown): ReadAnswer | undefined {
  const { choice, score, confidence, probabilities } = (isRecord(raw) ? raw : {}) as RawAnswer;
  const isConfidenceRefused = typeof confidence !== "number" || !(confidence >= 0 && confidence <= 1);
  if (isConfidenceRefused) return undefined;
  const distribution = readProbabilities(question, probabilities);
  const kept = distribution === undefined ? {} : { probabilities: distribution };
  if (question.type === "choice") return typeof choice === "string" && Object.hasOwn(question.criteria, choice) ? { value: choice, confidence, ...kept } : undefined;
  if (typeof score !== "number" || !Number.isFinite(score)) return undefined;
  const level = Math.round(score) + MIN_SCORE;
  return level >= MIN_SCORE && level <= MAX_SCORE ? { value: level, confidence, ...kept } : undefined;
}

/**
 * THE PROVIDER'S DISTRIBUTION (#4875), or `undefined` when it is not one this question could have: every key one of its options or levels, every value from 0 to 1, the total at
 * most 1 (plus {@link PROBABILITY_SLACK}). An EMPTY record is "none given" and not a distribution of zeros: other uses' replies and fixtures carry `{}`. A distribution that is
 * wrong anywhere is dropped whole, because a partial one would read as a smaller probability than the provider gave.
 *
 * @param question the question the distribution is for
 * @param raw the provider's probabilities for this question, not yet checked
 */
function readProbabilities(question: Question, raw: unknown): Record<string, number> | undefined {
  const entries = isRecord(raw) ? Object.entries(raw) : [];
  if (entries.length === 0) return undefined;
  const kept: Array<[string, number]> = [];
  for (const entry of entries) {
    if (!isKeptIfUsable(kept, question, entry)) return undefined;
  }
  const distribution = Object.fromEntries(kept);
  return Object.values(distribution).reduce((sum, p) => sum + p, 0) > 1 + PROBABILITY_SLACK ? undefined : distribution;
}

/**
 * Adds one entry under the key it is kept under, and says `false` when the question could not have it.
 * @param kept the pairs kept so far, extended in place
 * @param question the question the entry is for
 * @param entry the key the provider gave and the probability it gave for it
 */
function isKeptIfUsable(kept: Array<[string, number]>, question: Question, entry: [string, unknown]): boolean {
  const [key, probability] = entry;
  const at = probabilityKey(question, key);
  if (at === undefined || !isUsableProbability(probability)) return false;
  kept.push([at, probability]);
  return true;
}

function isUsableProbability(probability: unknown): probability is number {
  return typeof probability === "number" && probability >= 0 && probability <= 1;
}

/**
 * The key a probability is kept under: a choice's own name, or a score's zero-based position moved onto the 1..5 scale. `undefined` is a key the question does not have.
 *
 * @param question the question the key belongs to
 * @param key the key the provider gave
 */
function probabilityKey(question: Question, key: string): string | undefined {
  if (question.type === "choice") return Object.hasOwn(question.criteria, key) ? key : undefined;
  const level = Number(key) + MIN_SCORE;
  return /^\d+$/.test(key) && level >= MIN_SCORE && level <= MAX_SCORE ? String(level) : undefined;
}
