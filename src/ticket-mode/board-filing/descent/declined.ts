// @ts-check
/**
 * A ticket's decision that no more of a kind is wanted (HEY-324), read by fixed rules and not by a model. A sentence of its Decisions that says `no further` (or `more`, `new`, `other`, `follow-up`) `ticket` or `finding` declines a kind,
 * which is what follows `for`, `about`, `on` or `of`. A kind that holds a name (in backticks, a path, or a word with an inner capital or underscore) is told by the name; one that holds none by half of its words; and a sentence that
 * names no kind, or only "this kind", declines every finding of the ticket. A declined finding is listed as dropped, and a release files it. PURE.
 */
import { decisionsOf } from "../../ticket-decisions.ts";
import { tokensOf } from "../held.ts";
import { pathsIn, type Text } from "./subject.ts";

const DECLINES = /\bno\s+(?:further|more|new|other|follow-?up)\s+(?:tickets?|findings?)\b/i;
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
const namesIn = (kind: string): string[] => [...[...kind.matchAll(QUOTED_NAME)].map(([, name]) => name), ...pathsIn(kind), ...(kind.replace(QUOTED_NAME, " ").match(INNER_NAME) ?? [])];

/**
 * The sentence of the Decisions in `description` that declines `finding`, or null when none does.
 * @param description the description of the ticket whose run found it
 * @param finding the finding's words
 */
export const decliningSentence = (description: string, finding: Text): string | null =>
  sentencesOf(decisionsOf(description) ?? "").find((sentence) => DECLINES.test(sentence) && isOfKind(sentence, finding)) ?? null;

/**
 * Whether `finding` is of the kind the declining `sentence` names. PURE.
 * @param sentence a sentence that declines
 * @param finding the finding's words
 */
function isOfKind(sentence: string, finding: Text): boolean {
  const after = sentence.slice(DECLINES.exec(sentence)!.index);
  const [kind] = (KIND_FOLLOWS.exec(after)?.[1] ?? "").split(KIND_ENDS);
  const words = `${finding.title}\n${finding.description}`;
  const names = namesIn(kind);
  if (names.length > 0) return names.some((name) => words.includes(name));
  const wanted = [...tokensOf(kind)].filter((word) => !GENERIC.has(word));
  const held = tokensOf(words);
  return wanted.filter((word) => held.has(word)).length * 2 >= wanted.length;
}
