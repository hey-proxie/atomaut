// @ts-check
/**
 * module: what is never answered without a person, whatever the confidence (HEY-52). Code decides it before the model is asked and again on its answer, so no reply can talk its way past. A false hit costs only a wait.
 */
import { escalationItem } from "../decisions/escalation.ts";
import { CHAIRMAN_DECISION } from "../decisions/ticket-decisions.ts";
import { quotedLine } from "../round-limits/standoff-dispute.ts";
import { decisionsWithoutAutomatic } from "./entry.ts";
import type { Barring, Question } from "./never.types.ts";

/** Each group of words that parks a question, with what the group is about. "version" alone is in none. */
const WORD_GROUPS: readonly (readonly [string, RegExp])[] = [
  ["money or a price", /\b(?:money|prices?|priced|pricing|costs?|pay|paid|payments?|billing|invoices?|subscriptions?|purchas\w+|buy(?:ing)?)\b|[$€£]\s?\d/i],
  ["publishing, releasing or announcing", /\b(?:publish\w*|releas\w+|announc\w*)\b/i],
  ["deleting or discarding", /\b(?:delet\w+|discard\w*|destroy\w*|wip(?:e|es|ed|ing)|purg\w+|eras(?:e|es|ed|ing)|drop(?:s|ped|ping)? (?:the |a |all )?(?:data|database|tables?|branch(?:es)?|history|work)|clos(?:e|es|ed|ing) (?:the |this |that )?(?:pr|pull request))\b/i],
  ["signing in, credentials or access", /\b(?:sign(?:s|ed|ing)?[- ]?(?:in|on|up)|log(?:s|ged|ging)?[- ]?ins?|credentials?|tokens?|passwords?|secrets?|api[- ]?keys?|ssh|oauth|access(?:es|ed|ing)?|permissions?)\b/i],
  ["a licence", /\blicen[cs]\w*/i],
  ["a pinned version", /\b(?:un)?pin(?:s|ned|ning)?\b/i],
  ["the fleet or its workers", /\b(?:fleets?|screen[- ]?reader[- ]?workers?|worker (?:box(?:es)?|machines?|hosts?|images?))\b/i],
  ["a screen reader stack", /\b(?:screen[- ]?readers?|nvda|voiceover|jaws|orca|talkback|narrator)\b/i],
];

/** The labels of an entry's bullets, which a quote of the decision leaves out. */
const BULLET_LABEL = /\*\*(?:Question|Answer|Decision):\*\*/g;

/** Where one sentence ends and the next begins: a decision is often one long line, and a question quotes a sentence of it. */
const SENTENCE_END = /(?<=[.;?!])\s+/g;

/**
 * Why the question is parked without the model being asked, or null: it names an item of the escalation list, or {@link barredText} bars its words. PURE.
 * @param asked the question, the item it names, the ticket's description and the sources
 */
export function barredQuestion(asked: Question): string | null {
  const { question, escalation } = asked;
  if (escalationItem(escalation) !== undefined) return `it names ${escalation}, which always reaches a person`;
  return barredText(question, { what: "the question", against: asked });
}

/**
 * Why `text` (a question, or an answer to it) is not for the answerer, or null: it has a word of a group of {@link WORD_GROUPS}, or quotes a line that is a person's decision. PURE.
 * @param text the question or the answer
 * @param barring what it is called in the reason, and what it is read against
 * @param barring.what what `text` is, for the reason
 * @param barring.against the ticket's description and the sources
 */
export function barredText(text: string, { what, against }: Barring): string | null {
  const group = WORD_GROUPS.find(([, words]) => words.test(text));
  if (group !== undefined) return `${what} is about ${group[0]}, which a person answers`;
  return quotedLine(asWritten(text), personsDecisions(against).map(asWritten)) === null ? null : `${what} quotes a decision of a person`;
}

/** `text` with each `&lt;` read as `<`: the prompt shows the model its own tags that way, so a quote of such a line has it. PURE. */
function asWritten(text: string): string {
  return text.replaceAll("&lt;", "<");
}

/**
 * The lines that are a person's decision, whole and sentence by sentence: the ticket's own Decisions, automatic entries aside, and every line of a source that marks a chairman's decision. PURE.
 * @param question what the question is read against
 * @param question.ticket the ticket's description
 * @param question.sources the sources the answerer reads
 */
function personsDecisions({ ticket, sources }: Pick<Question, "ticket" | "sources">): readonly string[] {
  const marked = sources.flatMap(({ text }) => text.split("\n").filter((line) => CHAIRMAN_DECISION.test(line)));
  const lines = [decisionsWithoutAutomatic(ticket) ?? "", ...marked].map((text) => text.replaceAll(BULLET_LABEL, ""));
  return [...lines, ...lines.map((text) => text.replaceAll(SENTENCE_END, "\n"))];
}
