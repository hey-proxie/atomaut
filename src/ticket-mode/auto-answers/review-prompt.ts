// @ts-check
/** module: what the answering model is told of a reviewer's `needs a decision` (HEY-622): no source states that answer, so it is judged from the evidence, unlike a run's own question, which the sources must settle */
import type { Source } from "../decisions/auto-answer.types.ts";
import { NEVER_LINES, promptOf } from "../decisions/auto-answer/prompt.ts";

/** The label of the reviewer's verdict among the sources, which an answer to a reviewer's ask must cite (HEY-663). */
export const REVIEWER_VERDICT_LABEL = "the reviewer's verdict";

/** What the model is told before a reviewer's question and its sources. Changing a word changes what the replay's stored score measured: replay again. */
const REVIEW_RULES = [
  "A reviewer of an unattended worker's pull request asks the question below. Answer it \"yes\" or \"no\" by judging the evidence in the sources: the reviewer's verdict and the pull request's description say what was found, and the ticket, its parent and their files say what was asked for.",
  "No source states the answer itself, and that alone is no reason for a low confidence. Judge whether what is shown (a command's output, a line of code, a document quoted) bears out that the premise is false. A claim with nothing shown for it is not evidence.",
  "Do not guess, and add no fact the sources do not hold. When the evidence is missing, or two sources conflict on it, answer \"no\".",
  ...NEVER_LINES,
  "Reply with ONE JSON object and nothing else: {\"answer\": \"<yes or no, then why in one sentence>\", \"confidence\": <0 to 1, how sure you are that this yes or no is right>, \"sources\": [\"<the label of each source the evidence is in>\"], \"never\": <null, or the id of the item>}.",
];

/**
 * The prompt for a reviewer's ask. PURE.
 * @param question the reviewer's question
 * @param sources the sources the model is given
 */
export function reviewPrompt(question: string, sources: readonly Source[]): string {
  return promptOf(REVIEW_RULES, question, sources);
}
