// @ts-check
/**
 * Where a ticket's description holds After-merge lines (HEY-549), in the order they stand: the parts under an `After merge` heading of any level, and every bullet or paragraph that
 * begins with the label. Fenced, quoted and indented code is not read.
 */

import type { Above, Block, JustRead, ListStart, Read, Row, RowKind } from "./after-merge-blocks.types.ts";
import { labelOf } from "./after-merge-label.ts";

const AFTER_MERGE_HEADING = /^#{1,6}\s+after[\s-]*merge\b/i;
const HEADING = /^#{1,6}\s/;
const BULLET = /^\s*(?:[-*+]|\d+[.)])\s+(.*)$/;
/** The bullets an After-merge part is read by, when it has any. */
const PART_BULLET = /^\s*[-*]\s/;
const RULE = /^\s*(?:[-*_]\s*){3,}$/;
const QUOTE = /^\s*>/;
const FOLD = /^\s*(?:\+\+\+|>>>|<\/?details\b)/i;
/** A fence's opening line, a list marker before it or not: three or more backticks with none after them, or three or more tildes. */
const FENCE_OPEN = /^\s*(?:(?:[-*+]|\d+[.)])\s+)?(`{3,}(?=[^`]*$)|~{3,})/;
/** The indent that makes a line under no list a code block. */
const CODE_INDENT = /^(?: {4}|\t)/;
const BEFORE_MERGE = /^(?:\*\*)?before[\s-]*merge(?:\*\*)?[:.,]/i;
const TIME_BUDGET = /^(?:\*\*)?time budget\b[^:]{0,20}:/i;

/**
 * The words of every bullet and paragraph of `description` that is an After-merge line or may be one (a `None.` among them), in the order they stand. PURE.
 * @param description the ticket's description, as the tracker stores it
 */
export function afterMergeBlocks(description: string): string[] {
  const rows = rowsOf(description);
  const lines: string[] = [];
  let at = 0;
  while (at < rows.length) at = take(lines, isPartHeading(rows[at]) ? readPart(rows, at + 1) : readLabelled(rows, at));
  return lines;
}

/** Add what `read` found to `lines`, and give the index the walk goes on at. */
function take(lines: string[], read: Read): number {
  lines.push(...read.lines);
  return read.end;
}

/** The lines of `description`, each with what it is. PURE. */
function rowsOf(description: string): Row[] {
  const texts = description.split("\n").map((text) => text.trimEnd());
  const fences = fencedLines(texts).values();
  let above: Above = { kind: "blank", isInList: false, isInQuote: false };
  return texts.map((raw) => {
    const isFenced = fences.next().value === true;
    const row = rowOf(raw, isFenced ? "skip" : kindOf(raw, above));
    above = aboveAfter(above, { row, isFenced });
    return row;
  });
}

/**
 * Whether a code fence holds each of `lines`, its own two lines included. Only the same character, at least as many of it and nothing else, closes a fence, so inline code at a line's start and
 * a fence shown inside another hide nothing after them. A fence that is never closed ends at the next blank line or heading (HEY-549). This is not `linesOf`: its other callers read a
 * ticket's Decisions and a pull request's body with every line under an unclosed fence held, and must go on doing so. PURE.
 * @param lines the description's lines, trailing space taken off
 */
function fencedLines(lines: readonly string[]): boolean[] {
  let end = 0;
  return lines.map((text, at) => {
    if (at < end) return true;
    const open = FENCE_OPEN.exec(text)?.[1];
    if (open === undefined) return false;
    end = fenceEnd(lines, at, open);
    return true;
  });
}

/** The index past the fence that `open` begins at `at` of `lines`. PURE. */
function fenceEnd(lines: readonly string[], at: number, open: string): number {
  const close = lines.findIndex((text, index) => index > at && isClosing(text.trim(), open));
  if (close !== -1) return close + 1;
  const stop = lines.findIndex((text, index) => index > at && (text === "" || HEADING.test(text)));
  return stop === -1 ? lines.length : stop;
}

/** Whether the line `closing` closes the fence `open`. PURE. */
const isClosing = (closing: string, open: string): boolean => closing.startsWith(open) && closing === closing[0].repeat(closing.length);

/** The line `raw` of kind `kind`, with its indent and its words. PURE. */
function rowOf(raw: string, kind: RowKind): Row {
  const words = (kind === "bullet" ? BULLET.exec(raw)?.[1] : undefined) ?? raw;
  return { kind, raw, indent: raw.length - raw.trimStart().length, words: words.trim() };
}

/**
 * What the unfenced line `raw` is, given what is open `above` it. An unquoted line that carries on a quote's paragraph is quoted too. PURE.
 * @param raw the line
 * @param above what is open above it
 */
function kindOf(raw: string, above: Above): RowKind {
  if (raw === "") return "blank";
  if (FOLD.test(raw)) return "fold";
  if (QUOTE.test(raw)) return "skip";
  if (HEADING.test(raw)) return "heading";
  if (!above.isInList && CODE_INDENT.test(raw)) return "skip";
  if (RULE.test(raw)) return "blank";
  if (BULLET.test(raw)) return "bullet";
  return above.isInQuote ? "skip" : "text";
}

/**
 * What is open after `row`. A list goes on over blank lines, indented lines and a line that lazily carries a paragraph on. PURE.
 * @param above what was open above the line just read
 * @param read that line, and whether a fence holds it
 */
function aboveAfter(above: Above, read: JustRead): Above {
  const { kind, indent, raw } = read.row;
  const isLazy = kind === "text" && above.kind !== "blank";
  const isCarrying = kind === "blank" || indent > 0 || isLazy;
  const isQuoteOpen = QUOTE.test(raw) || (above.isInQuote && kind === "skip");
  return { kind, isInList: kind === "bullet" || (above.isInList && isCarrying), isInQuote: !read.isFenced && isQuoteOpen };
}

const isPartHeading = (row: Row): boolean => row.kind === "heading" && AFTER_MERGE_HEADING.test(row.raw);

/**
 * Read the After-merge part that begins at `from`, under its heading, up to the next heading.
 * @param rows the description's lines
 * @param from the index of the line after the heading
 */
function readPart(rows: readonly Row[], from: number): Read {
  const next = rows.findIndex((row, index) => index >= from && row.kind === "heading");
  const end = next === -1 ? rows.length : next;
  const part = rows.slice(from, end);
  return { lines: part.some(isPartBullet) ? bulletedPart(part) : prosePart(part), end };
}

const isPartBullet = (row: Row): boolean => row.kind === "bullet" && PART_BULLET.test(row.raw);

/** Each bullet of `part` is a line, nested ones too, with the indented lines that carry it on. Prose beside them is read only when it begins with the label. PURE. */
function bulletedPart(part: readonly Row[]): string[] {
  const lines: string[] = [];
  let isOpen = false;
  for (const [at, row] of part.entries()) {
    if (isOpen && !isPartBullet(row) && isCarryingOn(row)) lines.push(`${lines.pop()} ${row.raw.trim()}`);
    else if (isPartBullet(row) || isLabelledParagraph(part, at)) {
      lines.push(isPartBullet(row) ? row.words : paragraphAt(part, at).words);
      isOpen = isPartBullet(row);
    }
  }
  return lines;
}

/** Whether `row` is indented under the bullet above it. PURE. */
const isCarryingOn = (row: Row): boolean => ["text", "bullet"].includes(row.kind) && row.indent > 0;

/** Whether a paragraph that begins with the label starts at `at` of `rows`. PURE. */
const isLabelledParagraph = (rows: readonly Row[], at: number): boolean => rows[at].kind === "text" && isBlockStart(rows, at) && labelOf(rows[at].words) !== null;

/** With no bullet, each paragraph, numbered item or `+` item of `part` is a line, up to a collapsible block. PURE. */
function prosePart(part: readonly Row[]): string[] {
  const fold = part.findIndex(({ kind }) => kind === "fold");
  const rows = fold === -1 ? part : part.slice(0, fold);
  const lines: string[] = [];
  let at = 0;
  while (at < rows.length) at = take(lines, proseStep(rows, at));
  return lines;
}

/** The line that begins at `at` of the prose `rows`, when one does. A time budget is none. PURE. */
function proseStep(rows: readonly Row[], at: number): Read {
  if (!["bullet", "text"].includes(rows[at].kind)) return { lines: [], end: at + 1 };
  const { words, end } = blockAt(rows, at);
  return { lines: TIME_BUDGET.test(words) ? [] : [words], end };
}

/**
 * Read the block at `at` when it begins with the label, or the list it opens when the label stands alone.
 * @param rows the description's lines
 * @param at the index of the line read
 */
function readLabelled(rows: readonly Row[], at: number): Read {
  if (!isBlockStart(rows, at) || labelOf(rows[at].words) === null) return { lines: [], end: at + 1 };
  if (rows[at].kind === "bullet" && doesOpenList(rows, at)) return readList(rows, { from: at + 1, deeperThan: rows[at].indent });
  const { words, end } = blockAt(rows, at);
  return labelOf(words)?.rest === "" ? readList(rows, { from: end, deeperThan: -1 }) : { lines: [words], end };
}

/** Whether a bullet or a paragraph begins at `at` of `rows`. A line under one with no blank line between carries it on, except under a `Before merge:` paragraph: tickets write the pair on two adjoining lines. PURE. */
function isBlockStart(rows: readonly Row[], at: number): boolean {
  if (rows[at].kind === "bullet") return true;
  if (rows[at].kind !== "text") return false;
  const above = rows[at - 1]?.kind;
  return above === "text" ? isUnderBeforeMerge(rows, at) : above !== "bullet";
}

/** Whether the paragraph of `rows` that runs down to `at` begins `Before merge:`. PURE. */
function isUnderBeforeMerge(rows: readonly Row[], at: number): boolean {
  let first = at - 1;
  while (rows[first - 1]?.kind === "text") first--;
  return BEFORE_MERGE.test(rows[first].words);
}

/** Whether the labelled bullet at `at` of `rows` is a label alone with a list nested under it. PURE. */
function doesOpenList(rows: readonly Row[], at: number): boolean {
  const under = rows.slice(at + 1).find(({ kind }) => kind !== "blank" && kind !== "skip");
  return labelOf(rows[at].words)?.rest === "" && under?.kind === "bullet" && under.indent > rows[at].indent;
}

/**
 * Read a list, each item with what is indented under it. Blank lines may stand before and between the items.
 * @param rows the description's lines
 * @param list where it begins, and the indent its items must pass
 */
function readList(rows: readonly Row[], list: ListStart): Read {
  const lines: string[] = [];
  let at = list.from;
  while (isOfList(rows[at], list.deeperThan)) at = take(lines, listStep(rows, at));
  return { lines, end: at };
}

/** The item of a list that begins at `at` of `rows`, when one does. PURE. */
function listStep(rows: readonly Row[], at: number): Read {
  if (rows[at].kind === "blank") return { lines: [], end: at + 1 };
  const { words, end } = itemAt(rows, at);
  return { lines: [words], end };
}

/** Whether `row` goes on with a list whose bullets are indented past `deeperThan`. PURE. */
function isOfList(row: Row | undefined, deeperThan: number): boolean {
  if (row === undefined) return false;
  return row.kind === "blank" || (row.kind === "bullet" && row.indent > deeperThan);
}

/** The bullet at `at` of `rows` with the lines indented under it, or the paragraph that begins there. PURE. */
const blockAt = (rows: readonly Row[], at: number): Block => (rows[at].kind === "bullet" ? itemAt(rows, at) : paragraphAt(rows, at));

/** The paragraph that begins at `at` of `rows`: its wrapped lines, joined. PURE. */
function paragraphAt(rows: readonly Row[], at: number): Block {
  const next = rows.findIndex((row, index) => index > at && !isWrapped(rows, index));
  const end = next === -1 ? rows.length : next;
  return { words: rows.slice(at, end).map((row) => row.words).join(" "), end };
}

/** Whether the line at `at` of `rows` wraps the paragraph above it. PURE. */
function isWrapped(rows: readonly Row[], at: number): boolean {
  if (rows[at].kind !== "text") return false;
  return labelOf(rows[at].words) === null || !isUnderBeforeMerge(rows, at);
}

/** The bullet at `at` of `rows` with every line indented under it, bulleted or not, joined as one. Unread lines are left out. PURE. */
function itemAt(rows: readonly Row[], at: number): Block {
  const next = rows.findIndex((row, index) => index > at && !isUnder(row, rows[at].indent));
  const end = next === -1 ? rows.length : next;
  const words = rows.slice(at, end).filter(({ kind }) => kind === "bullet" || kind === "text").map((row) => row.words);
  return { words: words.join(" "), end };
}

/** Whether `row` leaves open the item whose bullet is indented `indent`: blank, unread, or indented further. PURE. */
function isUnder(row: Row, indent: number): boolean {
  if (row.kind === "heading") return false;
  return row.kind === "blank" || row.kind === "skip" || row.indent > indent;
}
