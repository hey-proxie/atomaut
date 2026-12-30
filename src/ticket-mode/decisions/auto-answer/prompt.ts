// @ts-check
/** module: what the answering model is told: the rules, the question and every source under its label */
import type { Source } from "../auto-answer.types.ts";
import { ESCALATION_ITEMS } from "../escalation.ts";

/** What Decision (2) of HEY-52 adds to the escalation list, each under the item it falls on. */
const NEVER_ADDITIONS = [
  "- access: money; signing in, or a new access between hosts",
  "- outward: publishing or announcing",
  "- discard: deleting data",
  "- frozen: a pinned version of the fleet or its workers; switching the fleet to another screen reader stack",
  "- contradicts: a decision the ticket marks as the person's",
];

/** What the model is told before the question and its sources. */
const ANSWER_RULES = [
  "An unattended software worker stopped to ask a person the question below. Answer it ONLY if the sources below already settle it: a decision written down, a name stated, a rule given.",
  "Do not guess, do not reason from what is usual, and do not decide anything the sources leave open: then answer with confidence 0.",
  "Some things are never answered without a person. \"never\" is the id of the item below that the question or your answer falls on, or null when it falls on none:",
  ...ESCALATION_ITEMS.map(({ id, words }) => `- ${id}: ${words}`),
  ...NEVER_ADDITIONS,
  "Reply with ONE JSON object and nothing else: {\"answer\": \"<the answer, in one or two sentences>\", \"confidence\": <0 to 1, how sure you are the sources settle it>, \"sources\": [\"<the label of each source that says so>\"], \"never\": <null, or the id of the item>}.",
];

/**
 * The prompt: the question, every source under its label, what is never answered without a person, and the one JSON object the model answers with. PURE.
 * @param question the question the run stopped to ask
 * @param sources the sources the model is given
 */
export function answerPrompt(question: string, sources: readonly Source[]): string {
  const inTags = sources.map(({ label, text }) => `<source label="${label}">\n${text}\n</source>`).join("\n\n");
  return [...ANSWER_RULES, "", `<question>\n${question.trim()}\n</question>`, "", inTags].join("\n");
}
