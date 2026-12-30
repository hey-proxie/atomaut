/**
 * Jev's score of a spec: the question, the verdict on the answer, and the label and wake a low score brings. A warning, never a refusal.
 */
import type { ScoreLevels } from "../decisions/decision-provider.types.ts";
import type { ReviewVerdict, ScoreAnswer, ScoreAsker, ScoreQuestion } from "./spec-review.types.ts";

export const SPEC_REVIEW_LABEL = "spec:review";
/** Woken when a spec scores below {@link SPEC_REVIEW_THRESHOLD}: the first reader for rows and process. */
export const SPEC_REVIEW_WAKE = "product-manager";
/** A score below this warns. On the provider's 1..5 scale, 3 is "an engineer would have to ask"; 1 and 2 are the readings that are a warning. */
export const SPEC_REVIEW_THRESHOLD = 3;
export const SPEC_REVIEW_QUESTION = "Could an engineer who has never seen this repo build this from the spec alone, with no questions?";

/**
 * Ask Jev through `ask` (the caller binds it to `decide`, so this file stays a leaf) and return the verdict. NEVER THROWS and NEVER BLOCKS: an `ask` that
 * throws is no reading, said in the reason, because this is a warning and the promotion has already been decided by the lint above.
 *
 * @param specText the spec block's text
 * @param ask asks the provider the score question about the spec
 */
export async function reviewSpec(specText: string, ask: ScoreAsker): Promise<ReviewVerdict> {
  try {
    return specReviewVerdict(await ask(specReviewQuestion(), specText));
  } catch (error) {
    return { warn: false, reason: `Jev could not be asked (${String((error as Error)?.message ?? error).split("\n", 1)[0]}), so there is no reading and no warning` };
  }
}

/**
 * What a score does. `fellBack` is the provider's own flag that the value is the deterministic fallback and not its reading: a fallback is NO reading, so it never
 * warns whatever number it carries. A score that is not a number in 1..5 is no reading either.
 *
 * @param answer the provider's answer, or null when it was not asked
 */
export function specReviewVerdict(answer: ScoreAnswer | null): ReviewVerdict {
  if (answer === null) return { warn: false, reason: "Jev was not asked, so there is no reading and no warning" };
  if (answer.fellBack) return { warn: false, reason: "Jev did not answer, so the fallback stood and there is no warning" };
  const score = typeof answer.value === "number" ? answer.value : NaN;
  if (!(score >= 1 && score <= 5)) return { warn: false, reason: `Jev's answer \`${String(answer.value)}\` is not a score from 1 to 5, so there is no reading` };
  if (score >= SPEC_REVIEW_THRESHOLD) return { warn: false, reason: `Jev scored the spec ${score} of 5, at or above ${SPEC_REVIEW_THRESHOLD}` };
  return { warn: true, reason: `Jev scored the spec ${score} of 5, below ${SPEC_REVIEW_THRESHOLD}: ${SPEC_REVIEW_QUESTION}`, label: SPEC_REVIEW_LABEL, wake: SPEC_REVIEW_WAKE, score };
}

const SPEC_REVIEW_LEVELS: ScoreLevels = [
  "No: the spec names no files, no assertion, or no command, so the builder would have to ask what is wanted.",
  "Mostly no: one required thing is missing or vague, and a builder would have to guess it.",
  "Partly: a builder could start, but at least one decision (a name, a value, a boundary) is left to them.",
  "Mostly yes: a builder could finish; one detail would be worth confirming.",
  "Yes: every file, assertion, command and exclusion is named; a builder needs to ask nothing.",
];

/**
 * The question as the provider is asked it. THE FALLBACK IS THE TOP LEVEL, on purpose: with no provider, a spec is not warned about, because a warning that
 * fires whenever Jev is down would put `spec:review` on every row and train product-manager to ignore it.
 */
export function specReviewQuestion(): ScoreQuestion {
  return {
    type: "score",
    instructions: `${SPEC_REVIEW_QUESTION} Score the spec block you are given by position: 1 is "no, it leaves a decision to the builder in several places"; 5 is "yes, every file, assertion and exclusion is named".`,
    levels: SPEC_REVIEW_LEVELS,
    fallback: 5,
  };
}
