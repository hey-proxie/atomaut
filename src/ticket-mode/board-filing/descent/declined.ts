// @ts-check
/**
 * A ticket's decision that no more of a kind is wanted (HEY-324), read by fixed rules and not by a model. A sentence of its `Decisions` sections declines a kind when it says that no `further` (or `more`, `new`, `other`, `follow-up`)
 * `ticket` or `finding` is wanted or needed, or opens with `No further ticket` followed by nothing or by the kind. A `Behaviour` section describes the product and declines nothing. The kind is what follows `for`, `about`, `on` or `of`. A kind that holds a name (in backticks, a path, or a word with an inner capital or underscore) is told by the name; one that holds none by half of its words; and a sentence that
 * names no kind, or only "this kind", declines every finding of the ticket. A declined finding is listed as dropped, and a release files it. PURE.
 */
import { present } from "../../../lib/present.ts";
import { withoutAutomaticAnswers } from "../../auto-answers/entry.ts";
import { linesOf, sectionEnd } from "../../decisions/ticket-decisions.ts";
import { tokensOf } from "../held/held.ts";
import { pathsIn } from "../paths-in.ts";
import type { ReasonedDrop } from "./declined.types.ts";
import type { Text } from "./subject.types.ts";

const NONE_OF = String.raw`\bno\s+(?:further|more|new|other|follow-?up)\s+(?:tickets?|findings?)\b`;
/** The ways a sentence declines: none is wanted or needed, the writer wants none, or the sentence opens with it and goes on to name the kind, or ends there. */
const DECLINING: readonly RegExp[] = [
  new RegExp(String.raw`${NONE_OF}.*?\b(?:is|are|will be)\s+(?:wanted|needed)\b`, "i"),
  new RegExp(String.raw`\bwants?\s+${NONE_OF}`, "i"),
  new RegExp(String.raw`^(?:[*+-]\s+)?(?:\*\*Decision:\*\*\s*)?${NONE_OF}(?=\s+(?:for|about|on|of)\b|\s*[.!]?$)`, "i"),
];
const DECLINES = new RegExp(NONE_OF, "i");
const DECISIONS_HEADING = /^(#{2,4})\s+decisions\b/i;
const KIND_FOLLOWS = /\b(?:for|about|on|of)\s+(.+)$/i;
/** Where the words of a kind end: at the verb that says it is not wanted, or at the next clause. */
const KIND_ENDS = /\s+(?:is|are|will be)\b|[:;,]\s|\.$/;
const QUOTED_NAME = /`([^`]+)`/g;
/** A word with an inner capital (`blankComments`) or an underscore (`run_log`). */
const INNER_NAME = /\b(?:\w*[a-z][A-Z]\w*|[A-Za-z0-9]+_\w+)\b/g;
/** Words that say "kind" and name none. */
const GENERIC: ReadonlySet<string> = new Set(["kind", "sort", "type"]);

/**
 * The sentences of `text`: a full stop ends one only before a space, so a file's name stays whole. PURE.
 * @param text the Decisions
 */
const sentencesOf = (text: string): string[] => text.split(/\n+|(?<=[.!?])\s+/).map((sentence) => sentence.trim()).filter((sentence) => sentence !== "");

/**
 * The names `kind` holds. PURE.
 * @param kind the words of a declined kind
 */
const namesIn = (kind: string): string[] => [...kind.matchAll(QUOTED_NAME).map(([, name]) => name), ...pathsIn(kind), ...(kind.replaceAll(QUOTED_NAME, " ").match(INNER_NAME) ?? [])];

/** Whether `sentence` says no more tickets are wanted. PURE. */
const isDeclining = (sentence: string): boolean => DECLINING.some((way) => way.test(sentence));

/** What the reason of a drop by a decision says; no other drop says it, and only such a drop is released. */
const DECLINED = "Decisions want no more of this kind";

/**
 * Why a finding of the run of `runKey` is dropped. PURE.
 * @param runKey the run's ticket key
 * @param sentence the sentence that declines it
 */
export const declinedReason = (runKey: string, sentence: string): string => `${runKey}'s ${DECLINED}: "${sentence}"`;

/**
 * The findings of `dropped` that a decision dropped, which a release still files. PURE.
 * @param dropped what the board dropped
 */
export const declinedIn = <Drop extends ReasonedDrop>(dropped: Readonly<Record<string, Drop>>): [string, Drop][] => Object.entries(dropped).filter(([, { reason }]) => reason.includes(DECLINED));

/**
 * The sentence of the Decisions in `description` that declines `finding`, or null when none does.
 * @param description the description of the ticket whose run found it
 * @param finding the finding's words
 */
export const decliningSentence = (description: string, finding: Text): string | null =>
  sentencesOf(decisionsIn(withoutAutomaticAnswers(description))).find((sentence) => isDeclining(sentence) && isOfKind(sentence, finding)) ?? null;

/**
 * Whether `finding` is of the kind the declining `sentence` names. PURE.
 * @param sentence a sentence that declines
 * @param finding the finding's words
 */
function isOfKind(sentence: string, finding: Text): boolean {
  const after = sentence.slice(present(DECLINES.exec(sentence), "the words that decline the kind").index);
  const [kind] = (KIND_FOLLOWS.exec(after)?.[1] ?? "").split(KIND_ENDS);
  const words = `${finding.title}\n${finding.description}`;
  const names = namesIn(kind);
  if (names.length > 0) return names.some((name) => words.includes(name));
  const wanted = [...tokensOf(kind)].filter((word) => !GENERIC.has(word));
  const held = tokensOf(words);
  return wanted.filter((word) => held.has(word)).length * 2 >= wanted.length;
}

/**
 * The lines under the `Decisions` headings of `description`, outside code fences. PURE.
 * @param description a ticket's description
 */
function decisionsIn(description: string): string {
  const lines = linesOf(description);
  const sections = lines.flatMap(({ text, fenced }, at) => {
    const heading = fenced ? null : DECISIONS_HEADING.exec(text);
    return heading === null ? [] : lines.slice(at + 1, sectionEnd(lines, at, heading[1].length));
  });
  return sections.filter(({ fenced }) => !fenced).map(({ text }) => text).join("\n");
}
