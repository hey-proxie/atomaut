// @ts-check
/**
 * Whether a body has an After-merge section, and which of its items lack a filled `Who:` or `How:`.
 */
import { linesOf } from "../../decisions/ticket-decisions.ts";
import type { Line } from "../../decisions/ticket-decisions.types.ts";
import { afterMergeSections, HTML_COMMENT, isEmptyHow, joined } from "./sections.ts";

const WHO_OR_HOW = /^\s*(?:[-*+]\s+|\d+[.)]\s+)?(?:\*\*|__)?(?:Who|How):/i;

const ITEM_START = /^(?:[-*+]|\d+[.)])\s/;

const HOW_LABEL = /\bHow\b[^:.\n]{0,60}:/;

const NONE_STATED = /^\s*(?:[-*+]\s+)?(?:\*\*|__|_)?none\b(?![^\n]*<[^<>\n]*>)/i;

/** Whether `body` has an After-merge section, outside a fence. PURE. */
export const hasAfterMergeSection = (body: string): boolean => afterMergeSections(linesOf(body)).length > 0;

/**
 * The first line of each item of an After-merge section that lacks a filled `Who:` or `How:`; a section that states `None — <why>` lacks nothing. PURE.
 * @param body the pull request's body
 */
export function unfilledAfterMergeItems(body: string): string[] {
  const lines = linesOf(body);
  return afterMergeSections(lines).flatMap(({ from, to }) => unfilledIn(lines.slice(from + 1, to), lines[from].text));
}

/** The items of the section `under` the heading `heading` that lack who or how, a label above the first item counting for each. PURE. */
function unfilledIn(under: readonly Line[], heading: string): string[] {
  const whole = joined(under);
  if (NONE_STATED.test(whole.replaceAll(HTML_COMMENT, "").trim())) return [];
  const items = sectionItems(under);
  const lead = whole.slice(0, whole.indexOf(items[0]));
  const isIncomplete = (item: string): boolean => {
    const isUnnamed = isEmptyHow(labelled(item, "Who")) && isEmptyHow(labelled(lead, "Who"));
    return isUnnamed || (isEmptyHow(labelled(item, "How")) && !HOW_LABEL.test(lead));
  };
  return items.filter(isIncomplete).map((item) => item.trim().split("\n", 1)[0] || heading);
}

/**
 * The items of one After-merge section, each a bullet with what follows it; an item that is only a `Who:` or `How:` label belongs to the one before, and a section with no bullet is one item. PURE.
 * @param lines the section's lines, its heading left out
 */
function sectionItems(lines: readonly Line[]): string[] {
  const starts = lines.flatMap(({ text, fenced }, at) => (!fenced && ITEM_START.test(text) && !WHO_OR_HOW.test(text) ? [at] : []));
  if (starts.length === 0) return [joined(lines)];
  return starts.map((from, at) => joined(lines.slice(from, starts[at + 1] ?? lines.length)));
}

/** The words after the `label` (`Who:` or `How:`) in `item`, up to the next label, or "" for none. PURE. */
function labelled(item: string, label: "Who" | "How"): string {
  const found = new RegExp(String.raw`(?:\*\*|__)?\b${label}\b[^:.\n]{0,60}:(?:\*\*|__)?([\s\S]*?)(?=(?:\*\*|__)?\b(?:Who|How)\b[^:.\n]{0,60}:|$)`).exec(item);
  return (found?.[1] ?? "").replaceAll(HTML_COMMENT, "").trim();
}
