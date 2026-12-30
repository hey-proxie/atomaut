/**
 * The Done-when items of a body, and how the patterns read one item.
 */

const DONE_WHEN_HEADING = /^[ \t]*#{1,6}[ \t]*done[- ]when\b/i;
const ANY_HEADING = /^[ \t]*#{1,6}[ \t]/;
const ITEM_START = /^ {0,3}(?:\d+[.)]|[-*+])[ \t]+/;
const FENCE = /^[ \t]*(```|~~~)/;

export const WITHIN = String.raw`(?:[^.]|\.(?=\d))*?`;
/** What an item QUOTES or names in code is a reference to a reading, not the ask: `a test whose Done-when reads "quoted on #4627"` is not itself a live check. */
export const QUOTED_SPAN = /"[^"]*"|\u{201C}[^\u{201D}]*\u{201D}|`[^`]*`/gu;

export function firstMatch(patterns: readonly RegExp[], item: string): RegExpExecArray | null {
  for (const pattern of patterns) {
    const found = pattern.exec(item);
    if (found) return found;
  }
  return null;
}

/**
 * The Done-when ITEMS of a body: a numbered or bulleted line with its wrapped continuations, else one item per paragraph. Fenced blocks are not items.
 * @param body the row's body
 */
export function doneWhenItems(body: string): string[] {
  return paragraphsOf(doneWhenSectionLines(body)).flatMap(paragraphItems);
}

function paragraphsOf(lines: string[]): string[][] {
  const paragraphs: string[][] = [];
  let paragraph: string[] = [];
  paragraphs.push(paragraph);
  for (const line of lines) {
    if (line.trim() === "") {
      paragraph = [];
      paragraphs.push(paragraph);
    } else paragraph.push(line);
  }
  return paragraphs;
}

function paragraphItems(paragraph: string[]): string[] {
  const items: string[] = [];
  for (const line of paragraph) {
    if (ITEM_START.test(line) || items.length === 0) items.push(line.replace(ITEM_START, "").trim());
    else items[items.length - 1] += ` ${line.trim()}`;
  }
  return items;
}

function doneWhenSectionLines(body: string): string[] {
  const lines: string[] = [];
  let isInSection = false;
  for (const line of unfencedLines(body)) {
    if (DONE_WHEN_HEADING.test(line)) isInSection = true;
    else if (ANY_HEADING.test(line)) isInSection = false;
    else if (isInSection) lines.push(line);
  }
  return lines;
}

function unfencedLines(body: string): string[] {
  const lines: string[] = [];
  let isFenced = false;
  for (const line of body.split(/\r\n|\r|\n/)) {
    if (FENCE.test(line)) isFenced = !isFenced;
    else if (!isFenced) lines.push(line);
  }
  return lines;
}
