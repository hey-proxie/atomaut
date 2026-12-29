// @ts-check
/** module: reading the model's reply, and what it comes to: answered, or parked with why */
import type { Decided, Reply, ReplyFields, Source } from "../auto-answer.types.ts";

/**
 * Whether a reply's answer is text with something in it. PURE.
 * @param answer the answer field of the reply
 */
const isAnswerText = (answer: unknown): answer is string => typeof answer === "string" && answer.trim() !== "";

/**
 * Whether a reply's confidence is a number from 0 to 1. PURE.
 * @param confidence the confidence field of the reply
 */
const isConfidence = (confidence: unknown): confidence is number => typeof confidence === "number" && confidence >= 0 && confidence <= 1;

/**
 * Whether a reply's sources are a list of labels. PURE.
 * @param sources the sources field of the reply
 */
const isLabelList = (sources: unknown): sources is string[] => Array.isArray(sources) && sources.every((label) => typeof label === "string");

/**
 * Whether a reply's `never` is there: an item's id, or null for none. PURE.
 * @param never the never field of the reply
 */
const isNever = (never: unknown): never is string | null => never === null || typeof never === "string";

/**
 * What the reply comes to at `threshold`: answered, with the sources it cites that it was given (their addresses kept), or parked with why: it could not be read, it says the question falls on something never answered without a person, it is under the threshold, or it cites none of the sources.
 * A wrong confident answer is worse than a wait.
 * PURE.
 * @param text the answerer's reply
 * @param sources the sources the answerer was given
 * @param threshold the confidence a reply needs to be answered
 */
export function decide(text: string, sources: readonly Source[], threshold: number): Decided {
  const reply = replyOf(text);
  if (reply === null) return { parked: "the answerer's reply could not be read" };
  if (reply.never !== null) return { parked: `the answerer says it falls on \`${reply.never}\`, which a person answers` };
  if (reply.confidence < threshold) return { parked: `the answerer was ${percent(reply.confidence)} sure, under the ${percent(threshold)} it needs` };
  const cited = sources.filter(({ label }) => reply.sources.includes(label)).map(({ label, url }) => (url === undefined ? { label } : { label, url }));
  if (cited.length === 0) return { parked: "the answerer cited none of the sources it was given" };
  return { answered: { answer: reply.answer, confidence: reply.confidence, sources: cited } };
}

/**
 * The reply read, or null when it is not the object the prompt asks for: a non-empty answer, a confidence from 0 to 1, a list of labels, and `never`. PURE.
 * @param text the answerer's reply
 */
export function replyOf(text: string): Reply | null {
  const read = objectIn(text) as ReplyFields | null;
  if (read === null || typeof read !== "object") return null;
  const { answer, confidence, sources, never } = read;
  const isWhole = isAnswerText(answer) && isConfidence(confidence) && isLabelList(sources);
  if (!isWhole || !isNever(never)) return null;
  return { answer: answer.trim(), confidence, sources, never };
}

/**
 * The JSON object in a reply: the reply itself, or the first `{` to the last `}`, which drops a fence or a sentence around it. Null when there is none. PURE.
 * @param text the answerer's reply
 */
export function objectIn(text: string): unknown {
  const from = text.indexOf("{");
  const to = text.lastIndexOf("}");
  if (from === -1 || to < from) return null;
  return parseOrNull(text.slice(from, to + 1));
}

function parseOrNull(json: string): unknown {
  try {
    return JSON.parse(json);
  } catch {
    return null;
  }
}

/**
 * A confidence from 0 to 1 as a whole percentage, such as `95%`. PURE.
 * @param confidence the confidence to show
 */
export const percent = (confidence: number): string => `${Math.round(confidence * 100)}%`;
