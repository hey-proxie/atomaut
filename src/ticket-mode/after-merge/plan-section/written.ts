// @ts-check
/**
 * Reading the `## After-merge checks` sections of a plan's text into the checks as they are written, before any is held to the rules.
 */
import { linesOf, sectionEnd } from "../../decisions/ticket-decisions.ts";
import type { Line } from "../../decisions/ticket-decisions.types.ts";
import type { BulletRead, Cursor, Written } from "../plan-section.types.ts";

const SECTION_LEVEL = 2;

const HEADING = /^##(?!#)\s+after[\s-]*merge\s+checks\s*$/i;

/** A bullet, with the indent before its marker and its text. */
const BULLET = /^(\s*)[-*]\s+(.*?)\s*$/;

/** A check's bullet: the line in a code span of any number of backticks. */
const QUOTE = /^(`+)\s?(.+?)\s?\1$/;

/** A field of a check: `<Name>: <value>`, the value maybe in a code span. */
const FIELD = /^(\w+):\s*(.*)$/;

/** A check's bullet as written: its quoted line, the fields under it by lower-case name, and the names of the fields that went on past their own line. */

/**
 * The value of a field, without the code span it may be written in. PURE.
 * @param value the field's value as written
 */
export const unquoted = (value: string): string => value.trim().replace(/^`+\s?(.*?)\s?`+$/, "$1");

/**
 * How many characters of white space a line starts with. PURE.
 * @param text the line
 */
const indentOf = (text: string): number => text.length - text.trimStart().length;

/**
 * The lines under each `## After-merge checks` heading of a plan, outside a fence. PURE.
 * @param plan the text of one plan
 */
export function sectionLines(plan: string): Line[] {
  const lines = linesOf(plan);
  return lines.flatMap(({ text, fenced }, at) => (!fenced && HEADING.test(text.trimEnd()) ? lines.slice(at + 1, sectionEnd(lines, at, SECTION_LEVEL)) : []));
}

/**
 * The checks a section's lines write, or why a bullet is not one: a top-level bullet is a quoted line, and the bullets indented under it are its fields. PURE.
 * @param lines the lines of a section
 */
export function writtenChecks(lines: readonly Line[]): Written[] | string {
  const refusal = bulletRefusal(lines);
  if (refusal !== null) return refusal;
  const written: Written[] = [];
  let cursor: Cursor = { top: -1, field: null };
  for (const each of lines) {
    cursor = writtenLine(each, written, cursor);
  }
  return written;
}

/**
 * Reads one line of the section onward from `cursor`: where the reading of the section stands, the indent of the current top-level bullet and the field the bullets under it are on.
 * @param line the line, with its text and whether it is in a fence
 * @param line.text the line's text
 * @param line.fenced whether the line is inside a code fence
 * @param written the checks written so far, which the line may add to or continue
 * @param cursor where the reading of the section stands before this line
 */
function writtenLine({ text, fenced }: Line, written: Written[], cursor: Cursor): Cursor {
  if (fenced || text.trim() === "") return cursor;
  const bullet = BULLET.exec(text);
  const last = written.at(-1);
  if (isStartOfCheck(bullet, cursor.top)) return startCheck(bullet, written);
  if (bullet !== null && last !== undefined) return readField(bullet, last, cursor);
  if (last !== undefined && cursor.field !== null && indentOf(text) > cursor.top) last.spilled.add(cursor.field);
  return cursor;
}

function startCheck(bullet: RegExpExecArray, written: Written[]): Cursor {
  written.push({ line: QUOTE.exec(bullet[2])?.[2].trim() ?? "", fields: new Map(), spilled: new Set() });
  return { top: bullet[1].length, field: null };
}

function readField(bullet: RegExpExecArray, last: Written, cursor: Cursor): Cursor {
  const [, name, value] = FIELD.exec(bullet[2]) ?? [];
  const field = name === undefined ? null : name.toLowerCase();
  if (field !== null) last.fields.set(field, value.trim());
  return { top: cursor.top, field };
}

/**
 * Whether the bullet starts a new top-level check: it is a bullet, and either no check has started or the bullet sits at or above the current top level.
 * @param bullet the bullet match, or null when the line is not a bullet
 * @param top the current top level's indent, or -1 before any check
 * @returns whether the bullet starts a new check
 */
function isStartOfCheck(bullet: RegExpExecArray | null, top: number): bullet is RegExpExecArray {
  if (bullet === null) return false;
  return top === -1 || bullet[1].length <= top;
}

function bulletRefusal(lines: readonly Line[]): string | null {
  let read: BulletRead = { refusal: null, top: -1 };
  for (const each of lines) {
    read = bulletLine(each, read.top);
    if (read.refusal !== null) return read.refusal;
  }
  return null;
}

function bulletLine({ text, fenced }: Line, top: number): BulletRead {
  if (fenced || text.trim() === "") return { refusal: null, top };
  const bullet = BULLET.exec(text);
  if (!isStartOfCheck(bullet, top)) return { refusal: null, top };
  const refusal = QUOTE.exec(bullet[2]) === null ? `its bullet "${bullet[2]}" is not \`\` - \`<the After-merge line>\` \`\`` : null;
  return { refusal, top: bullet[1].length };
}
