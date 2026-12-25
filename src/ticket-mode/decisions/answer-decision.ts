// @ts-check

import { type Line, linesOf, sectionEnd } from "./ticket-decisions.ts";

/** What the entry records: the question the run asked as the board held it, the answer the person gave as they gave it, whom it is from and the day (`YYYY-MM-DD`). */
export type AnsweredDecision = Readonly<{ question: string; answer: string; who: string; date: string }>;

/** The most characters of the name an entry is headed with, and of who runs a line the planner moves to After merge: one line either way. */
export const WHO_CHARS = 60;

const FENCE = /^\s*(```|~~~)/;
const HEADING = /^#{1,6}\s/;

/**
 * One bullet: the label, the text's first line, and every later line indented to stay inside the bullet. PURE.
 * @param label the bold word the bullet starts with, such as Question
 * @param text what the bullet says, over one or more lines
 */
export const bulletOf = (label: string, text: string): string =>
  `* **${label}:** ${closedFences(text.trim()).split("\n").map((line, at) => (at === 0 || line === "" ? line : `  ${line}`)).join("\n")}`;

/**
 * The text with its code fence closed when it opens one it does not close: an open fence would hide every later line of the description, and the entries after this one, from `decisionsOf`. PURE.
 * @param text the bullet's text, which may hold a code fence
 */
function closedFences(text: string): string {
  const fences = text.split("\n").filter((line) => FENCE.test(line)).length;
  return fences % 2 === 0 ? text : `${text}\n\`\`\``;
}

/**
 * The entry's heading. The heading and the bullets under it are the form `decisionsOf` (`ticket-decisions.ts`) reads, for the reviewer and the briefs that quote it for planners and workers.
 * @param decision the entry's name and day
 * @param decision.who the name the entry is from
 * @param decision.date the day it was made, as YYYY-MM-DD
 */
export const decisionHeading = ({ who, date }: Pick<AnsweredDecision, "who" | "date">): string => `## Decisions (${who}, ${date})`;

/**
 * The two bullets of an entry. PURE.
 * @param decision the question and answer of an entry
 * @param decision.question the question the run asked
 * @param decision.answer the answer the person gave
 */
const bulletsOf = ({ question, answer }: Pick<AnsweredDecision, "question" | "answer">): string => `${bulletOf("Question", question)}\n${bulletOf("Answer", answer)}`;

/**
 * The description with the entry added: under its own heading when that is the description's last section, else as a new last section. `added` is false, and the description unchanged, when its last entry is
 * the same question and answer already. `heading` is the heading the entry stands under, which for a pair already there is the heading it was written under. PURE.
 * @param description the description the entry is added to
 * @param decision the answer to record, with its name and day
 */
export const withAnswer = (description: string, decision: AnsweredDecision): Readonly<{ description: string; added: boolean; heading: string }> =>
  withEntry(description, bulletsOf(decision), decisionHeading(decision));

/**
 * The description with `bullets` added under `heading`, unless they already end it: the placement and de-duplication every entry shares. Only the latest entry counts: the same answer given again after another one is a new entry, and a retry after a failed delivery writes nothing twice. PURE.
 * @param description the description the bullets are added to
 * @param bullets the bullets of the entry, as `bulletsOf` writes them
 * @param heading the heading the entry stands under
 */
function withEntry(description: string, bullets: string, heading: string): Readonly<{ description: string; added: boolean; heading: string }> {
  const body = description.trimEnd();
  if (body.endsWith(bullets)) return { description, added: false, heading: lastHeading(body) ?? heading };
  if (body === "") return { description: `${heading}\n\n${bullets}\n`, added: true, heading };
  const underIt = lastHeading(body) === heading;
  return { description: `${body}\n\n${underIt ? "" : `${heading}\n\n`}${bullets}\n`, added: true, heading };
}

/**
 * The text of the last heading outside a code fence, or null when the description has none. PURE.
 * @param description the description to search
 */
export function lastHeading(description: string): string | null {
  let inFence = false;
  let last: string | null = null;
  for (const line of description.split("\n")) {
    if (FENCE.test(line)) inFence = !inFence;
    else if (!inFence && HEADING.test(line)) last = line.trimEnd();
  }
  return last;
}

/** A decision a person records with no question before it (A11-467's `add_decision`): its text, whom it is from and the day (`YYYY-MM-DD`). */
export type RecordedDecision = Readonly<{ text: string; who: string; date: string }>;

/**
 * The description with a person's decision added as one `**Decision:**` bullet, placed and de-duplicated as {@link withAnswer} places an answer: under the same heading when that is the last section, and not added
 * again when the latest entry is the same decision. PURE.
 * @param description the description the decision is added to
 * @param decision the decision a person recorded, with its name and day
 */
export const withDecision = (description: string, decision: RecordedDecision): Readonly<{ description: string; added: boolean; heading: string }> =>
  withEntry(description, bulletOf("Decision", decision.text), decisionHeading(decision));

/** The name an entry is headed with when none is given and the tracker cannot say whose key it holds. */
export const UNNAMED = "a person";
const DATED_HEADING = /^## Decisions \((.*), (\d{4}-\d{2}-\d{2})\)\s*$/;

/**
 * `text` as its letters and digits only, since a tracker may reformat markdown. PURE.
 * @param text the text to reduce to its letters and digits
 */
export const wordsOf = (text: string): string => text.replace(/[^\p{L}\p{N}]+/gu, "").toLowerCase();

/**
 * Whether the `description`'s Decisions already hold the `decision`'s text under its name, dated on or after its date, in any position (HEY-272): what a repeat of a write that may have landed asks, since another
 * person's entry can stand after it. PURE.
 * @param description the description to search
 * @param decision the decision that may already be written
 */
export function holdsDecision(description: string, decision: RecordedDecision): boolean {
  const wanted = wordsOf(bulletOf("Decision", decision.text));
  return sectionsSince(description, decision).some((section) => section.split(/^(?=[*-] \*\*)/m).some((bullet) => wordsOf(bullet) === wanted));
}

/**
 * The body of each Decisions section of `description` headed with the name `since` gives and its day or a later one. PURE.
 * @param description the description to search
 * @param since the name and day a section must carry
 */
function sectionsSince(description: string, since: Pick<RecordedDecision, "who" | "date">): string[] {
  const lines = linesOf(description);
  return lines.flatMap(({ text, fenced }, at) => (!fenced && isHeadedSince(text, since) ? [bodyUnder(lines, at)] : []));
}

/**
 * Whether `line` heads a Decisions section of the name `since` gives, dated its day or later. PURE.
 * @param line one line of the description
 * @param since the name and day a section must carry
 */
function isHeadedSince(line: string, since: Pick<RecordedDecision, "who" | "date">): boolean {
  const heading = DATED_HEADING.exec(line);
  return heading !== null && heading[2] >= since.date && isSameName(heading[1], since.who);
}

/**
 * Whether an entry headed `written` may be the one of `who`: a name the tracker could not be asked for, then or now, matches any. PURE.
 * @param written the name the entry is headed with
 * @param who the name asked for
 */
const isSameName = (written: string, who: string): boolean => written === who || written === UNNAMED || who === UNNAMED;

/**
 * The text of the section whose heading is at `from` in `lines`. PURE.
 * @param lines the lines of the description
 * @param from the line of the heading
 */
const bodyUnder = (lines: readonly Line[], from: number): string => lines.slice(from + 1, sectionEnd(lines, from, 2)).map(({ text }) => text).join("\n");
