// @ts-check

import type { AfterMergeLine } from "../board-view/view-types-and-filters.ts";

/** A level-2 heading, which ends a section; the `###` headings under it do not. */
const LEVEL_TWO = /^##(?!#)\s/;
const DONE_WHEN = /^##\s+done[\s-]*when\s*$/i;
const ACCEPTANCE = /^##\s+acceptance(?:[\s-]*criteria)?\s*$/i;

const BEFORE_MERGE_HEADING = /^###(?!#)\s+before[\s-]*merge\b/i;
const LIST_MARK = /^\s*(?:[-*]\s+)?/;
const AFTER_MERGE_HEADING = /^###(?!#)\s+after[\s-]*merge\b/i;
const ANY_HEADING = /^#{1,6}\s/;
const BULLET = /^\s*[-*]\s+(.*)$/;
const NONE = /^none\b/i;

/**
 * Whether the character at `at` is a full stop that ends a sentence: the last character, or followed by a space. PURE.
 * @param text the line the character is in
 * @param at the index of the character read
 */
const isSentenceEnd = (text: string, at: number): boolean => text[at] === "." && (at === text.length - 1 || text[at + 1] === " ");

/** The most words, and the most characters, an owner read from a line may have, so a whole clause or sentence is never read as one. */
const OWNER_WORDS = 6;
const OWNER_CHARS = 40;

/** Whether `text` is short enough to be an owner: 1 to {@link OWNER_WORDS} words, and no more than {@link OWNER_CHARS} characters with no backtick. PURE. */
const isOwnerShaped = (text: string): boolean => text !== "" && text.length <= OWNER_CHARS && !text.includes("`") && text.split(/\s+/).length <= OWNER_WORDS;

/** The prefix form, `<owner>: <what is checked>`: the text before the line's first colon, which a space or the line's end follows. */
const PREFIX = /^([^:]*):(?:\s|$)/;

/** The prefix of a line that names who runs its check by the plan's word, `Runner: agent. …`: the word names a role, not an owner, and no form is tried after it. */
export const RUNNER_PREFIX = "Runner";

/** The place form, `On <place> after …`, `On <place> before …` or `On <place>, …`: where the check is run, at the head of the line. */
const PLACE = /^(On\s+[^,`]+?)(?=\s+(?:after|before)\b|,)/i;

/** A head that ends on one of these, as "On the next release" and "On every restart" do, says when a check is run, so it is no place. */
const EVENT = /\b(?:release|run|merge|push|restart|update|upgrade|install|deploy|start|boot|day|week|nightly)s?$/i;

/**
 * The subject form, `<runner> <verb> …`: a role's session ("The chairman's session", "The release manager's session", "Chairman's session"), the chairman or the person, at the head of the line
 * and followed by a word in lower case. A session is tried before its owner, so "The chairman's session moves" reads the session.
 */
const SUBJECT = /^((?:The (?:\S+ ){0,2}\S+|\p{Lu}\S*)['’]s session|The (?:chairman|person))\s+(?=\p{Ll})/u;

/**
 * The trailing form, `<line>. <who runs it>, <when>, with <command>`: the clause after the first sentence, up to its first comma. "" when there is none. PURE.
 * @param line one line of a ticket's Done-when section
 */
const trailingClause = (line: string): string => afterFirstSentence(line).split(",", 1)[0].replace(/\.$/, "").trim();

/**
 * The text from the first sentence's end: a full stop followed by a space or the end, outside a pair of backticks. Empty when the line has one sentence. PURE.
 * @param text the line read
 */
function afterFirstSentence(text: string): string {
  let isInCode = false;
  for (let at = 0; at < text.length; at++) {
    if (text[at] === "`") isInCode = !isInCode;
    if (!isInCode && isSentenceEnd(text, at)) return text.slice(at + 1).trim();
  }
  return "";
}

/**
 * Whether a line goes on with the bullet above it: it is indented and not blank. PURE.
 * @param text the line read
 */
const isContinuingBullet = (text: string): boolean => /^\s/.test(text) && text.trim() !== "";

/**
 * The lines under the After-merge heading of a ticket's `## Done-when` section, each with who runs it. A bullet that continues on indented lines is one line. A section that
 * says `None.`, an empty one, a missing one and a ticket with no Done-when give none. The Before-merge lines are not read: they are merge conditions, which a merged pull request met. PURE.
 * @param description the ticket's description, as the tracker stores it
 */
export function afterMergeLines(description: string | undefined): AfterMergeLine[] {
  const part = partOf(description, AFTER_MERGE_HEADING);
  return bulletsUnder(part).filter((line) => line !== "" && !NONE.test(line)).map((line) => ({ line, owner: ownerOf(line) }));
}

/**
 * The lines of the part of the ticket's Done-when under the heading `heading` matches, up to the next heading of any level; none when there is no such part. PURE.
 * @param description the ticket's description, as the tracker stores it
 * @param heading what the part's heading matches
 */
function partOf(description: string | undefined, heading: RegExp): string[] {
  const lines = doneWhenOf(description)?.split("\n") ?? [];
  const from = lines.findIndex((line) => heading.test(line.trimEnd()));
  if (from === -1) return [];
  const rest = lines.slice(from + 1);
  const next = rest.findIndex((line) => ANY_HEADING.test(line));
  return next === -1 ? rest : rest.slice(0, next);
}

/**
 * Whether the ticket's Done-when has a Before-merge part that says `None` and lists nothing else, as a ticket that builds nothing is written (HEY-385). A description with no such part says nothing, so it is not one. PURE.
 * @param description the ticket's description, as the tracker stores it
 */
export function hasNothingBeforeMerge(description: string | undefined): boolean {
  const said = partOf(description, BEFORE_MERGE_HEADING).filter((line) => line.trim() !== "");
  return NONE.test(said[0]?.replace(LIST_MARK, "") ?? "") && said.slice(1).every(isContinuingBullet);
}

function bulletsUnder(scanned: string[]): string[] {
  const bullets: string[] = [];
  for (const text of scanned) {
    const bullet = BULLET.exec(text);
    if (bullet !== null) bullets.push(bullet[1].trim());
    else if (isContinuingBullet(text) && bullets.length > 0) bullets[bullets.length - 1] += ` ${text.trim()}`;
  }
  return bullets;
}

/**
 * Who runs a line, read from the first of the forms tickets write it in that the line matches: the prefix form ("Chairman session: …", "On the agents host: …"), the place form
 * ("On the agents host after the release, …"), the subject form ("The chairman chooses …"), then the trailing form, each only when what it reads is shaped like an owner. Null when the line names no one. PURE.
 * @param line one line of a ticket's Done-when section
 */
export function ownerOf(line: string): string | null {
  if (PREFIX.exec(line)?.[1]?.trim() === RUNNER_PREFIX) return null;
  const read = [PREFIX.exec(line)?.[1]?.trim(), placeAtHead(line), SUBJECT.exec(line)?.[1], trailingClause(line)];
  return read.find((owner): owner is string => owner !== undefined && isOwnerShaped(owner)) ?? null;
}

/** The place `line` begins with, in the {@link PLACE} form, or undefined when it begins with none. PURE. */
function placeAtHead(line: string): string | undefined {
  const head = PLACE.exec(line)?.[1];
  return head === undefined || EVENT.test(head) ? undefined : head;
}

/**
 * The ticket's `## Done-when` section, its heading included, or null when the description has none (or is empty).
 * @param description the ticket's description, as the tracker stores it
 */
export function doneWhenOf(description: string | undefined): string | null {
  return sectionOf(description, DONE_WHEN);
}

/**
 * What the ticket's `description` asks of a pull request, as the reviewer is sent it: its `## Done-when` section, then its `## Acceptance` (or `## Acceptance criteria`) section, each whole with its heading, or null when it has neither.
 * A ticket with only `## Acceptance` would give its reviewer no contract, so there would be no line to compare a declared gap with. PURE.
 */
export function contractOf(description: string | undefined): string | null {
  const sections = [DONE_WHEN, ACCEPTANCE].map((heading) => sectionOf(description, heading)).filter((section) => section !== null);
  return sections.length === 0 ? null : sections.join("\n\n");
}

/**
 * The first section of `description` under a line `heading` matches, that line included, up to the next level-2 heading, or null when there is none. PURE.
 * The reviewer cannot read linear, so a section is quoted whole, its `###` parts included. The pool holds each run's ticket as the tracker stores it, so the section is taken from that description.
 */
function sectionOf(description: string | undefined, heading: RegExp): string | null {
  if (!description) return null;
  const lines = description.split("\n");
  const from = lines.findIndex((line) => heading.test(line.trimEnd()));
  if (from === -1) return null;
  const rest = lines.slice(from + 1);
  const next = rest.findIndex((line) => LEVEL_TWO.test(line));
  return [lines[from], ...(next === -1 ? rest : rest.slice(0, next))].join("\n").trim();
}
