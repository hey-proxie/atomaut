// @ts-check
/**
 * The lines of a ticket's Done-when: its sections, its Before-merge and After-merge parts, and their bullets.
 */

import { sectionEnd } from "../../decisions/ticket-decisions.ts";
import type { Line } from "../../decisions/ticket-decisions.types.ts";
import type { Part } from "../after-merge-move.types.ts";
import type { Bullet, BulletRead, BulletText, Span } from "./done-when.types.ts";

const BEFORE_MERGE = /^###(?!#)\s+before[\s-]*merge\b/i;

export const AFTER_MERGE = /^###(?!#)\s+after[\s-]*merge\b/i;

const DONE_WHEN = /^##(?!#)\s+done[\s-]*when\s*$/i;

/** Any `### <part>` heading. */
export const PART_HEADING = /^###(?!#)\s/;

/** A bullet: its marker with the indent before it, and its text, without the carriage return a tracker may end a line with. */
export const BULLET = /^(\s*[-*]\s+)(.*?)\r?$/;

/**
 * The index of the first line in `span` (the whole text by default) that is no fenced line and matches `heading`, or -1. PURE.
 *
 * @param lines the ticket's lines
 * @param heading the pattern the line must match
 * @param span the lines to look in, from `from` up to `to`
 * @param span.from the first line index to look in
 * @param span.to the index past the last line to look in
 */
export const headingAt = (lines: readonly Line[], heading: RegExp, { from = 0, to = lines.length }: Partial<Span> = {}): number =>
  lines.findIndex(({ text, fenced }, at) => at >= from && at < to && !fenced && heading.test(text.trimEnd()));

/** A line that opens or closes a tracker's collapsible block, such as `+++ Agent notes`: the Done-when it follows ends there. */
const COLLAPSIBLE = /^\s*(?:\+\+\+|>>>)/;

/** The level of a `## <section>` heading, and of a `### <part>` heading under it. */
export const SECTION_LEVEL = 2;

const PART_LEVEL = 3;

/**
 * Whether a line of a Done-when with no parts is one of its lines: not blank, fenced or a heading. PURE.
 *
 * @param line a line of the description
 * @param line.text the line's text
 * @param line.fenced whether the line is inside a code fence
 */
const isPlainLine = ({ text, fenced }: Line): boolean => !fenced && text.trim() !== "" && !/^#{1,6}\s/.test(text);

/**
 * How many characters of white space a line starts with. PURE.
 *
 * @param text the line's text
 */
const indentOf = (text: string): number => text.length - text.trimStart().length;

/** The bullets of a part, each with where it starts, where it ends (its indented lines go with it), and its text, trimmed. In a Done-when with no parts, every other line that is neither blank nor a heading is one too. PURE.
 *
 * @param lines the ticket's lines
 * @param part the part to read, or null for none
 */
export function bulletsOf(lines: readonly Line[], part: Part | null): BulletText[] {
  if (part === null) return [];
  const bullets: Bullet[] = [];
  for (let at = part.heading + 1; at < part.end; at++) readBulletLine({ lines, at, bullets, partless: part.partless === true });
  return bullets.map(({ start, end, text }) => ({ start, end, text }));
}

function readBulletLine({ lines, at, bullets, partless }: BulletRead): void {
  const { text, fenced } = lines[at];
  const bullet = fenced ? null : BULLET.exec(text);
  const last = bullets.at(-1);
  const isGoesOn = last !== undefined && last.end === at && text.trim() !== "" && indentOf(text) > last.indent;
  if (isGoesOn) last.end = at + 1;
  else if (bullet !== null) bullets.push({ start: at, end: at + 1, text: bullet[2].trim(), indent: indentOf(text) });
  else if (partless && isPlainLine(lines[at])) bullets.push({ start: at, end: at + 1, text: text.trim(), indent: indentOf(text) });
}

/**
 * The ticket's Before-merge part: its `### Before merge` part, or, when its Done-when has neither that nor an `### After merge` part, the whole Done-when up to its next heading or a collapsible block (A11-484). Null when
 * the ticket has no Done-when, or has only an After-merge part. PURE.
 *
 * @param lines the ticket's lines
 */
export function beforeMergeOf(lines: readonly Line[]): Part | null {
  const before = partOf(lines, BEFORE_MERGE);
  if (before !== null || partOf(lines, AFTER_MERGE) !== null) return before;
  const heading = headingAt(lines, DONE_WHEN);
  if (heading === -1) return null;
  const to = sectionEnd(lines, heading, SECTION_LEVEL);
  const collapsible = lines.findIndex(({ text, fenced }, at) => at > heading && at < to && !fenced && COLLAPSIBLE.test(text));
  return { heading, end: collapsible === -1 ? to : collapsible, partless: true };
}

/**
 * Where the `### <part>` heading of the ticket's Done-when is, and where its part ends; null when the ticket has no such part. PURE.
 *
 * @param lines the ticket's lines
 * @param part the pattern of the part's heading
 */
export function partOf(lines: readonly Line[], part: RegExp): Part | null {
  const doneWhen = headingAt(lines, DONE_WHEN);
  if (doneWhen === -1) return null;
  const heading = headingAt(lines, part, { from: doneWhen + 1, to: sectionEnd(lines, doneWhen, SECTION_LEVEL) });
  return heading === -1 ? null : { heading, end: sectionEnd(lines, heading, PART_LEVEL) };
}
