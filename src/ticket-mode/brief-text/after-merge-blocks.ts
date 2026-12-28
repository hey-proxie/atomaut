// @ts-check
/**
 * Where a ticket's description holds After-merge lines (HEY-549), in the order they stand: the parts under an `After merge` heading of any level, and every bullet or paragraph that
 * begins with the label. Fenced, quoted and indented code is not read.
 */

import type { Block, Row, RowKind } from "./after-merge-blocks.types.ts";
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
const BEFORE_MERGE = /^(?:\*\*)?before[\s-]*merge(?:\*\*)?[:.,]/i;
const TIME_BUDGET = /^(?:\*\*)?time budget\b[^:]{0,20}:/i;
/** The indent that makes a line under no list a code block. */
const CODE_INDENT = 4;

/**
 * The words of every bullet and paragraph of `description` that is an After-merge line or may be one (a `None.` among them), in the order they stand. PURE.
 * @param description the ticket's description, as the tracker stores it
 */
export function afterMergeBlocks(description: string): string[] {
  const rows = rowsOf(description);
  const found: string[] = [];
  let at = 0;
  while (at < rows.length) at = isPartHeading(rows[at]) ? readPart(rows, at + 1, found) : readLabelled(rows, at, found);
  return found;
}

const isPartHeading = (row: Row): boolean => row.kind === "heading" && AFTER_MERGE_HEADING.test(row.raw);

/** The lines of `description`, each with what it is. PURE. */
function rowsOf(description: string): Row[] {
  let isInList = false;
  let isInQuote = false;
  const lines = description.split("\n");
  const isFenced = fencedLines(lines);
  let above: RowKind = "blank";
  return lines.map((text, at) => {
    const fenced = isFenced[at];
    const raw = text.trimEnd();
    const indent = raw.length - raw.trimStart().length;
    const kind = fenced ? "skip" : kindOf(raw, { isInList, isInQuote });
    isInQuote = !fenced && (QUOTE.test(raw) || (isInQuote && kind === "skip"));
    const isLazy = kind === "text" && above !== "blank";
    isInList = kind === "bullet" || (isInList && (kind === "blank" || indent > 0 || isLazy));
    above = kind;
    return { kind, indent, raw, words: (kind === "bullet" ? BULLET.exec(raw)![1] : raw).trim() };
  });
}

/**
 * Whether a code fence holds each of `lines`, its own two lines included. Only the same character, at least as many of it and nothing else, closes a fence, so inline code at a line's start and
 * a fence shown inside another hide nothing after them. PURE.
 * @param lines the description's lines
 */
function fencedLines(lines: readonly string[]): boolean[] {
  let open: string | null = null;
  return lines.map((text) => {
    if (open === null) {
      open = FENCE_OPEN.exec(text)?.[1] ?? null;
      return open !== null;
    }
    const closing = text.trim();
    if (closing.startsWith(open) && closing === closing[0].repeat(closing.length)) open = null;
    return true;
  });
}

/**
 * What the unfenced line `raw` is, given whether a list or a quote is open above it. An unquoted line that carries on a quote's paragraph is quoted too. PURE.
 * @param raw the line
 * @param above what is open above it
 * @param above.isInList whether a bullet's list is open
 * @param above.isInQuote whether a quote's paragraph is open
 */
function kindOf(raw: string, { isInList, isInQuote }: { isInList: boolean; isInQuote: boolean }): RowKind {
  if (raw === "") return "blank";
  if (FOLD.test(raw)) return "fold";
  if (QUOTE.test(raw)) return "skip";
  if (HEADING.test(raw)) return "heading";
  if (!isInList && /^(?: {4}|\t)/.test(raw)) return "skip";
  if (RULE.test(raw)) return "blank";
  if (BULLET.test(raw)) return "bullet";
  return isInQuote ? "skip" : "text";
}

/**
 * Read the block at `at` into `found` when it begins with the label, or the list it opens when the label stands alone. PURE apart from `found`.
 * @param rows the description's lines
 * @param at the index of the line read
 * @param found the words read so far
 * @returns the index of the next line to read
 */
function readLabelled(rows: readonly Row[], at: number, found: string[]): number {
  if (!isBlockStart(rows, at) || labelOf(rows[at].words) === null) return at + 1;
  if (rows[at].kind === "bullet" && doesOpenList(rows, at)) return readList(rows, at + 1, { found, deeperThan: rows[at].indent });
  const block = blockAt(rows, at);
  if (labelOf(block.words)!.rest !== "") {
    found.push(block.words);
    return block.end;
  }
  return readList(rows, block.end, { found, deeperThan: -1 });
}

/** Whether the labelled bullet at `at` is a label alone with a list nested under it. PURE. */
function doesOpenList(rows: readonly Row[], at: number): boolean {
  const under = rows.slice(at + 1).find(({ kind }) => kind !== "blank" && kind !== "skip");
  return labelOf(rows[at].words)!.rest === "" && under?.kind === "bullet" && under.indent > rows[at].indent;
}

/**
 * Whether a bullet or a paragraph begins at `at`. A line under a bullet or a paragraph with no blank line between carries it on, except under a `Before merge:` paragraph: tickets write the
 * pair on two adjoining lines. PURE.
 */
function isBlockStart(rows: readonly Row[], at: number): boolean {
  if (rows[at].kind === "bullet") return true;
  const above = rows[at - 1]?.kind;
  if (rows[at].kind !== "text") return false;
  return above === "text" ? isUnderBeforeMerge(rows, at) : above !== "bullet";
}

/** Whether the paragraph that runs down to `at` begins `Before merge:`. PURE. */
function isUnderBeforeMerge(rows: readonly Row[], at: number): boolean {
  let first = at - 1;
  while (rows[first - 1]?.kind === "text") first--;
  return BEFORE_MERGE.test(rows[first].words);
}

/** The bullet at `at` with the lines indented under it, or the paragraph that begins there. PURE. */
const blockAt = (rows: readonly Row[], at: number): Block => (rows[at].kind === "bullet" ? itemAt(rows, at) : paragraphAt(rows, at));

/** The paragraph that begins at `at`: its wrapped lines, joined. PURE. */
function paragraphAt(rows: readonly Row[], at: number): Block {
  const next = rows.findIndex((row, index) => index > at && (row.kind !== "text" || (labelOf(row.words) !== null && isUnderBeforeMerge(rows, index))));
  const end = next === -1 ? rows.length : next;
  return { words: rows.slice(at, end).map((row) => row.words).join(" "), end };
}

/** The bullet at `at` with every line indented under it, bulleted or not, joined as one. Unread lines are left out. PURE. */
function itemAt(rows: readonly Row[], at: number): Block {
  const next = rows.findIndex((row, index) => index > at && !isUnder(row, rows[at].indent));
  const end = next === -1 ? rows.length : next;
  const words = rows.slice(at, end).filter(({ kind }) => kind === "bullet" || kind === "text").map((row) => row.words);
  return { words: words.join(" "), end };
}

/** Whether `row` leaves open the item whose bullet is indented `indent`: blank, unread, or indented further. PURE. */
const isUnder = (row: Row, indent: number): boolean => row.kind === "blank" || row.kind === "skip" || (row.kind !== "heading" && row.indent > indent);

/**
 * Read the list that begins at `from`, each item with what is indented under it, into `found`. Blank lines may stand before and between the items.
 * @param rows the description's lines
 * @param from the index the list begins at
 * @param list what is read
 * @param list.found the words read so far
 * @param list.deeperThan the indent the items must pass: the labelled bullet's, or -1 after a paragraph
 * @returns the index past the list
 */
function readList(rows: readonly Row[], from: number, { found, deeperThan }: { found: string[]; deeperThan: number }): number {
  let at = from;
  while (at < rows.length && (rows[at].kind === "blank" || (rows[at].kind === "bullet" && rows[at].indent > deeperThan))) {
    if (rows[at].kind === "blank") at++;
    else {
      const item = itemAt(rows, at);
      found.push(item.words);
      at = item.end;
    }
  }
  return at;
}

/**
 * Read the After-merge part that begins at `from`, under its heading, into `found`.
 * @param rows the description's lines
 * @param from the index of the line after the heading
 * @param found the words read so far
 * @returns the index of the heading that ends the part, or the description's end
 */
function readPart(rows: readonly Row[], from: number, found: string[]): number {
  const next = rows.findIndex((row, index) => index >= from && row.kind === "heading");
  const end = next === -1 ? rows.length : next;
  const part = rows.slice(from, end);
  if (part.some(isPartBullet)) readBulletedPart(part, found);
  else readProsePart(part, found);
  return end;
}

const isPartBullet = (row: Row): boolean => row.kind === "bullet" && PART_BULLET.test(row.raw);

/** Each bullet of the part is a line, nested ones too, with the indented lines that carry it on. Prose beside them is read only when it begins with the label. */
function readBulletedPart(part: readonly Row[], found: string[]): void {
  let open: number | null = null;
  part.forEach((row, at) => {
    if (isPartBullet(row)) open = found.push(row.words) - 1;
    else if ((row.kind === "text" || row.kind === "bullet") && row.indent > 0 && open !== null) found[open] += ` ${row.raw.trim()}`;
    else if (row.kind === "text" && isBlockStart(part, at) && labelOf(row.words) !== null) {
      found.push(paragraphAt(part, at).words);
      open = null;
    }
  });
}

/** With no bullet, each paragraph, numbered item or `+` item of the part is a line, up to a collapsible block. A time budget is none. */
function readProsePart(part: readonly Row[], found: string[]): void {
  const fold = part.findIndex(({ kind }) => kind === "fold");
  const rows = fold === -1 ? part : part.slice(0, fold);
  let at = 0;
  while (at < rows.length) {
    if (rows[at].kind !== "bullet" && rows[at].kind !== "text") at++;
    else {
      const block = blockAt(rows, at);
      if (!TIME_BUDGET.test(block.words)) found.push(block.words);
      at = block.end;
    }
  }
}
