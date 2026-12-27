// @ts-check
/** Whether a `ready` row has made its tier decision. A leaf: relative imports of leaves only. */
import type { EntryBody, ReadyRow } from "./untiered-ready-rows.types.ts";
import { HAIKU_TIER_LABEL } from "./worker-profile.ts";

const FENCE = /^[ \t]*(```|~~~)/;
/** A line OPENING `Tier: sonnet -- ` and then at least one non-blank character: the reason the chairman's direction asks for. */
const TIER_LINE = /^[ \t]*Tier:[ \t]+sonnet[ \t]+--[ \t]+\S/i;

const labelNames = (row: ReadyRow): string[] => (row.labels ?? []).map((label) => (typeof label === "string" ? label : String(label?.name)));
const textOf = (entry: EntryBody | string): string => (typeof entry === "string" ? entry : String(entry?.body ?? ""));

/**
 * The decision is a field, not a sentence, so the label or a `Tier: sonnet -- <reason>` line counts, and `Tier: sonnet --` with nothing after it is a decision nobody made.
 * @param row the row to read
 * @returns the row has made a tier decision: the label, or the line in its body or a comment
 */
export function hasTierDecision(row: ReadyRow): boolean {
  return labelNames(row).includes(HAIKU_TIER_LABEL)
    || hasTierLine(String(row.body ?? ""))
    || (row.comments ?? []).some((comment) => hasTierLine(textOf(comment)));
}

/** @param text @returns {boolean} some line outside every fenced code block opens `Tier: sonnet -- <reason>` */
function hasTierLine(text: string): boolean {
  let isFenced = false;
  for (const line of text.split(/\r?\n/)) {
    if (FENCE.test(line)) isFenced = !isFenced;
    else if (!isFenced && TIER_LINE.test(line)) return true;
  }
  return false;
}
