// @ts-check
/** The ticket keys a body names, and where: its `Closes`, `Refs` and `Blocked-by:` lines, and every closing word the tracker would act on. A leaf, as `ticket-references.ts` is. */
import type { Keywords } from "../../../plugins/contracts/tracker-records.types.ts";
import type { LineReference } from "../ticket-references.types.ts";
import type { ClosingMention } from "./reference-lines.types.ts";

/**
 * A `Closes` or `Refs` line, at the start of a line, as a worker writes it, with or without bold around its verb: the tracker's two words.
 * @param keywords the tracker's two words
 * @param keywords.closing the tracker's closing word
 * @param keywords.nonClosing the tracker's non-closing word
 */
const referenceLine = ({ closing, nonClosing }: Keywords): RegExp => new RegExp(
  String.raw`^[ \t]*(?:[-*>][ \t]+)?(?:\*\*|__)?(${escapeRegExp(closing)}|${escapeRegExp(nonClosing)})(?:\*\*|__)?:?(?:\*\*|__)?[ \t]+(\S.*)$`, "gm");
const escapeRegExp = (word: string): string => RegExp.escape(word);
/** A ticket's key, or a pull request's `#N`, as one word of a reference, with the markdown or punctuation a worker wraps it in. */
export const REFERENCED = /^[*_`(]*([A-Za-z][A-Za-z0-9]*-\d+|#\d+)[*_`).,;:]*$/;

/** A ticket's key, as the tracker writes it, inside a longer text. */
const KEY_IN_TEXT = String.raw`[A-Za-z][A-Za-z0-9]*-\d+\b`;

/**
 * Every word `keywords` completes a ticket by anywhere in a body: its `closingWords`, and always its closing keyword, which completes a ticket too. PURE.
 * @param keywords the tracker's two words
 * @param keywords.closing the tracker's closing word
 * @param keywords.closingWords the tracker's other words that complete a ticket, if any
 */
export const closingWordsOf = ({ closing, closingWords = [] }: Keywords): readonly string[] => new Set([closing, ...closingWords].map((word) => word.toLowerCase())).values().toArray();

/**
 * Whether two ticket keys are one ticket's, whatever case a body writes them in. PURE.
 * @param a a ticket key
 * @param b the other ticket key
 */
export const isSameKey = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase();

/**
 * Whether `name` is the key of another ticket of `key`'s team (`A11-31` beside `A11-74`), whatever case a body writes them in. PURE.
 * @param name a ticket key a body names
 * @param key the ticket's own key
 */
export const isTeammate = (name: string, key: string): boolean => !isSameKey(name, key) && name.slice(0, name.lastIndexOf("-")).toLowerCase() === key.slice(0, key.lastIndexOf("-")).toLowerCase();

/**
 * A body's `Closes` and `Refs` lines: each verb, the first word after it, and the ticket keys or pull request numbers its words name. A reason after a dash is not a name, and a word that is not a key is not one either.
 * @param body the pull request's body
 * @param keywords the tracker's two words
 */
export function referencesIn(body: string, keywords: Keywords): LineReference[] {
  return body.matchAll(referenceLine(keywords)).map(([, verb, rest]) => {
    const [named, ...reasons] = rest.split(/\s(?:--|—)\s/);
    const words = named.split(/[\s,;]+/).filter((word) => word !== "");
    const reason = reasons.join(" — ").trim();
    return { verb, first: words[0] ?? "", names: words.map((word) => REFERENCED.exec(word)?.[1]).filter((name): name is string => name !== undefined), reason };
  }).toArray();
}

/** A ticket's key as the tracker writes it (`A11-127`), and nothing else: not a pull request's `#N`, which `REFERENCED` also reads. */
const TICKET_KEY = /^[A-Za-z][A-Za-z0-9]*-\d+$/;

/**
 * Whether a word is a ticket's key in full, as the tracker writes it. PURE.
 * @param word the word to test
 */
export const isTicketKey = (word: string): boolean => TICKET_KEY.test(word);

/**
 * Every closing word of the tracker followed by ticket keys, ANYWHERE in `body` : any case, on word boundaries, with an optional colon or markdown between, and a list of keys as the tracker reads it
 * (`Fixes ENG-123, DES-5 and ENG-256`). It reads a code span, a fence and a quoted example as it reads prose, because the tracker's integration does. `referencesIn` reads only the lines a worker writes the ticket on; this reads what the tracker acts on. PURE.
 * @param body the pull request's body
 * @param keywords the tracker's two words
 */
export function closingMentionsIn(body: string, keywords: Keywords): ClosingMention[] {
  const words = closingWordsOf(keywords).map(escapeRegExp).join("|");
  const list = String.raw`${KEY_IN_TEXT}(?:[ \t]*(?:,|&|\band\b)[ \t]*(?:\band\b[ \t]*)?${KEY_IN_TEXT})*`;
  const mention = new RegExp(String.raw`\b(?:${words})\b[ \t:*_\`'"(\[]*(${list})`, "gi");
  return body.matchAll(mention).map(({ 0: found, 1: named, index = 0 }) => ({
    line: lineAt(body, index + found.length - 1).trim(), names: named.matchAll(new RegExp(KEY_IN_TEXT, "g")).map(([name]) => name).toArray(),
  })).toArray();
}

/**
 * The line of `text` that holds the character at `at`. PURE.
 * @param text the text to search
 * @param at the index of a character in it
 */
function lineAt(text: string, at: number): string {
  const start = text.lastIndexOf("\n", at - 1) + 1;
  const end = text.indexOf("\n", at);
  return text.slice(start, end === -1 ? undefined : end);
}

/** A body's `Blocked-by:` line, at the start of a line, with or without a list marker or bold around its label: the ticket keys it names follow. */
const BLOCKED_BY_LINE = /^[ \t]*(?:[-*>][ \t]+)?(?:\*\*|__)?Blocked-by:(?:\*\*|__)?[ \t]*(\S.*)$/gim;

/**
 * The ticket that owns a red check a run cannot mend, or null when none is named: the first ticket other than the run's own (`key`) that the pull request's `Blocked-by:` line names, else the first
 * key of the run's team that the check's own error lines name (its refusal text: `A11-127 retires this check`). A key of another team in a log is not read, since `UTF-8` and `SHA-256` are written
 * the same way. PURE.
 * @param key the run's own ticket key
 * @param body the pull request's body
 * @param errorLines the check's error lines
 */
export function ownerOfRed(key: string, body: string, errorLines: readonly string[]): string | null {
  const blocker = blockedByIn(body).find((name) => !isSameKey(name, key));
  if (blocker !== undefined) return blocker;
  const named = errorLines.flatMap((line) => line.matchAll(new RegExp(KEY_IN_TEXT, "g")).map(([name]) => name).toArray());
  return named.find((name) => isTeammate(name, key)) ?? null;
}

/**
 * The ticket keys a body's `Blocked-by:` lines name, in the order written, each once: `Blocked-by: A11-127, A11-130`. A word that is not a ticket's key is not one. PURE.
 * @param body the pull request's body
 */
export function blockedByIn(body: string): string[] {
  const words = body.matchAll(BLOCKED_BY_LINE).flatMap(([, rest]) => rest.split(/[\s,;]+/).filter((word) => word !== "")).toArray();
  return new Set(words.map((word) => REFERENCED.exec(word)?.[1]).filter((name): name is string => name !== undefined && isTicketKey(name))).values().toArray();
}
