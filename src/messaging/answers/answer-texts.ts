/**
 * The words a press is told, and the comment and quoted text a press writes to a row: what the chairman reads, and what the row keeps.
 */
import { PROVENANCE } from "./answer-provenance.ts";
import { FALLBACK_RECIPIENT, RECIPIENT } from "../converse.ts";
import type { CommentFields } from "./answer-texts.types.ts";

/** What a "Do it for me" press is told: plain words, and nothing of what the queue holds. */
export const FORME_QUEUED = "I've asked your session to do this. Nothing happens until it reads the queue.";
export const FORME_ALREADY = "Your session was already asked about this. Nothing was written again.";
/** What a press is told when neither the liaison nor the fallback took its order: plain words, nothing of the queue's refusal in them. */
export const ORDER_LOST = `I couldn't pass that to the ${RECIPIENT} or to ${FALLBACK_RECIPIENT}, so nothing was sent. Press again to retry.`;
export const MAX_ASK_QUOTED = 500;

/**
 * The comment body. The first line is the provenance line the design specifies; a reply's text follows it quoted.
 * @param fields the message the press sat under, when the answer was made, the option chosen or null, and the reply's text or null
 * @param fields.ref the message ref the press sat under
 * @param fields.at when the answer was made
 * @param fields.option the option chosen, or null
 * @param fields.text the reply's text, or null
 */
// eslint-disable-next-line unicorn/prefer-default-parameters -- a null text is quoted as an empty reply, which a destructuring default would not do
export function answerComment({ ref, at, option, text }: CommentFields): string {
  const head = `${PROVENANCE}, message ${ref}, ${at}:`;
  return option ? `${head} ${option.id} (${option.label})` : `${head} reply\n\n${quoted(text ?? "")}`;
}

/**
 * The text as a blockquote that no parser reads as a line of its own or as an HTML comment.
 * @param text the text to quote
 */
export function quoted(text: string): string {
  const inert = text.replaceAll("<!--", "&lt;!--").replaceAll("-->", "--&gt;");
  return inert.split(/\r?\n/).map((line) => `> ${line}`).join("\n");
}

/**
 * The ask as the chairman was shown it, on one line: what the order is about.
 * @param sent the SENT line the press sat under
 */
export function askOf(sent: Record<string, any>): string {
  const text = typeof sent.text === "string" ? sent.text : "";
  return text.replaceAll(/\s+/g, " ").trim().slice(0, MAX_ASK_QUOTED);
}
