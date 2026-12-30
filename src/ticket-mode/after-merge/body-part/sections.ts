// @ts-check
/**
 * Where the After-merge sections of a pull request's body are, where an item of one ends, and what counts as nothing said.
 */
import { sectionEnd, span } from "../../decisions/ticket-decisions.ts";
import type { Line } from "../../decisions/ticket-decisions.types.ts";
import type { LineRange } from "../body-part.types.ts";

const AFTER_MERGE_SECTION = /^(#{2,6})\s+after[\s-]*merge\b/i;

export const HOW_LINE = /^\s*(?:[-*]\s+)?After-merge-how:[ \t]*(\d+)[ \t]*(?:—|–|--|-|:)?([^]*)$/;

const INDENTED = /^\s+\S/;

const PLACEHOLDER = /^<[^<>]*>$/;

export const HTML_COMMENT = /<!--[\s\S]*?-->/g;

/**
 * The index past the item that starts at `at`: the first line under it that is not indented, or is another `After-merge-how:` line. PURE.
 * @param lines the body's lines
 * @param at the index the item starts at
 * @param to the index no item passes
 */
export function itemEnd(lines: readonly Line[], at: number, to: number): number {
  return span(at + 1, to).find((under) => !INDENTED.test(lines[under].text) || HOW_LINE.test(lines[under].text)) ?? to;
}

/**
 * Whether the words given for `how` a line is run say nothing: blank, or still a `<...>` placeholder. PURE.
 * @param how the words given
 */
export function isEmptyHow(how: string): boolean {
  return how.trim() === "" || PLACEHOLDER.test(how.trim());
}

export const joined = (lines: readonly Line[]): string => lines.map(({ text }) => text).join("\n");

/**
 * The line ranges of every section whose heading starts "After merge", outside a fence. PURE.
 * @param lines the body's lines
 */
export function afterMergeSections(lines: readonly Line[]): LineRange[] {
  return lines.flatMap(({ text, fenced }, from) => {
    const heading = fenced ? null : AFTER_MERGE_SECTION.exec(text);
    return heading === null ? [] : { from, to: sectionEnd(lines, from, heading[1].length) };
  });
}
