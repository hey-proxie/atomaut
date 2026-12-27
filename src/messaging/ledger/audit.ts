import { MESSAGING_AUDIENCE_MISUSE_KIND } from "../../failures/failure-ledger.ts";
import type { FailureEvent } from "../../failures/failure-ledger.types.ts";
import { ANSWER_PREFIX, NEEDS_CHAIRMAN_LABEL } from "../../project/project-vocabulary.ts";
import { redact } from "./ledger.ts";
import type { MisuseEntry } from "./audit.types.ts";

/** A text is an ask in an announcement's clothes when it carries any of these (case-insensitive): the project's own labels, read from its vocabulary and not spelled here. */
export const REQUEST_MARKERS: readonly string[] = Object.freeze([NEEDS_CHAIRMAN_LABEL, ANSWER_PREFIX]);
/** "reply" as a word: a request for the chairman to answer in the channel, which is one-way. */
export const REPLY_REQUEST = /\breply\b/i;
export const EXCERPT_LENGTH = 80;

export const HALF = Object.freeze({ question: "announcement-question", row: "ask-row", record: "ask-record" });

/**
 * THE one predicate for an announcement's text, read by the guard (`deliver` in `core.ts`) and the detector (`misuseOf`) alike, so they cannot disagree.
 * A `release:` quotes a change log (label names such as "once its answer:ceo is removed", a "reply" or a `?` in its notes), so it asks nobody and none of the
 * checks apply to it. Every other key is read for all three.
 * @param key the announcement's key, whose part before the first colon names its kind
 * @param text the announcement's text
 */
export const isAnnouncementAsking = (key: string, text: string): boolean => key.split(":", 1)[0] !== "release" && isAskingSomething(text);

/**
 * Whether the text asks the chairman something: a line ending `?`, a request marker, or the word "reply".
 * @param text the announcement's text to read
 * @param markers the request markers to look for, by default the project's own
 */
export function isAskingSomething(text: string, markers: readonly string[] = REQUEST_MARKERS): boolean {
  const lowered = text.toLowerCase();
  const endsInQuestion = text.split(/\r?\n/).some((line) => line.trimEnd().endsWith("?"));
  return endsInQuestion || markers.some((marker) => lowered.includes(marker)) || REPLY_REQUEST.test(text);
}

/**
 * The entry for an announcement that `deliver()` REFUSED (agent-org#1222): nothing was sent, so the ref names the key that was held, not a provider message.
 * @param key the announcement's key, which the entry's ref names
 * @param text the announcement's text, quoted in the excerpt
 */
export function refusalEventOf(key: string, text: string): FailureEvent {
  return eventOf({ misuse: { half: HALF.question, messageRef: key, excerpt: excerptOf(text) }, at: undefined });
}

/**
 * The ledger entry: `<message ref> <half> "<excerpt>"`, one line, with no tab or newline (`parseFailureLedger` throws on one).
 * @param entry the misuse to record and the time it was seen
 * @param entry.misuse the misuse the entry records
 * @param entry.at the time the misuse was seen, or undefined when it is unknown
 */
export function eventOf({ misuse, at }: MisuseEntry): FailureEvent {
  const ref = `${misuse.messageRef} ${misuse.half} ${JSON.stringify(misuse.excerpt)}`.replaceAll(/[\t\r\n]/g, " ");
  return { classKey: MESSAGING_AUDIENCE_MISUSE_KIND, ref, ...(at === undefined ? {} : { at }) };
}

/**
 * One whitespace-collapsed, redacted, cut excerpt: the entry is one tab-free line, and a secret is never shown half.
 * @param text the text to quote, empty when there is none
 */
export function excerptOf(text: unknown): string {
  return redact(String(text ?? "")).replaceAll(/\s+/g, " ").trim().slice(0, EXCERPT_LENGTH);
}
