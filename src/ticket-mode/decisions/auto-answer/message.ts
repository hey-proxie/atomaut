// @ts-check
/** module: the message the run is sent with its automatic answer */
import { AUTOMATIC_RANK } from "../../auto-answers/entry.ts";
import type { AutoAnswer } from "../../queue/ticket-reads/auto-answer-record.types.ts";
import type { WrittenEntry } from "../auto-answer.types.ts";
import { percent } from "./reply.ts";

/**
 * The text of an answer in quotes, each line marked as a quote. PURE.
 * @param text the text to quote
 */
const quoted = (text: string): string => text.trim().split("\n").map((line) => `> ${line}`.trimEnd()).join("\n");

/**
 * The message the run is sent: the question, the automatic answer with its sources, where the ticket records it, and what to do with it. PURE.
 * The entry is headed as automatic, so it is never read as a person's word.
 * @param question the question the run stopped to ask
 * @param automatic the automatic answer
 * @param automatic.answer the answer, in the model's words
 * @param automatic.confidence how sure the model was, from 0 to 1
 * @param automatic.sources the sources the answer cites
 * @param entry where the ticket records the answer
 * @param entry.heading the heading the entry stands under
 * @param entry.url the ticket's address
 */
export function messageOf(question: string, { answer, confidence, sources }: Omit<AutoAnswer, "question" | "at">, { heading, url }: WrittenEntry): string {
  const cited = sources.map(({ label, url }) => `- ${label}${url === undefined ? "" : ` (${url})`}`).join("\n");
  return `The board answered your question automatically, from what is already written down (${percent(confidence)} sure). No person has seen it yet.\n\nYour question:\n\n${quoted(question)}\n\n`
    + `The answer:\n\n${quoted(answer)}\n\nIts sources:\n\n${cited}\n\n`
    + `The board recorded it in the ticket's Decisions, under the heading \`${heading}\`, at ${url}. ${AUTOMATIC_RANK}\n\n`
    + "Carry on with this answer. It is not a person's decision: list it under \"Decisions made without a person\" in your pull request body, with these sources, and never write that a person decided it. "
    + "A person may still overrule it through the board, and you will be told. Write the outcome file again as the last thing you do.";
}
