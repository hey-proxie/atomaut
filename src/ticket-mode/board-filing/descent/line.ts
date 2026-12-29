// @ts-check
/**
 * A filed finding's line of descent (HEY-324): the ticket whose run found it, then that one's, back to a ticket no run found. The filing ledger holds the line of what it filed; for a ticket filed before, the line is read from the
 * sentence `Found by <KEY>'s worker outside its ticket's Region.` of its description.
 */
import type { LineReads } from "./line.types.ts";

/** The most steps a walk takes. */
export const LINE_STEPS = 50;

const FOUND_BY = /^Found by ([A-Za-z0-9]+-\d+)'s worker outside its ticket's Region\./gm;

/**
 * The sentence that says which run found a finding.
 * @param runKey the run's ticket key
 */
export const foundByLine = (runKey: string): string => `Found by ${runKey}'s worker outside its ticket's Region.`;

/**
 * The ticket whose run found the ticket with `description`, or null. The last such line is read: the board appends it. PURE.
 * @param description a ticket's description
 */
export const parentIn = (description: string): string | null => description.matchAll(FOUND_BY).toArray().at(-1)?.[1] ?? null;

/**
 * The line of a finding of the run of `runKey`, nearest first: `runKey`, its parent, and so on up.
 * @param reads the ledger's lines and the tracker
 * @param runKey the run's ticket key
 */
export async function lineOf(reads: LineReads, runKey: string): Promise<string[]> {
  return [...new Set(await climbedFrom(reads, [], runKey))].slice(0, LINE_STEPS);
}

/**
 * The tickets `below`, then `key` and the ones above it: as the ledger holds the line of `key`, else one parent at a time, until a ticket names none or one already in the line.
 * @param reads the ledger's lines and the tracker
 * @param below the line so far, nearest first
 * @param key the ticket the walk is at
 */
async function climbedFrom(reads: LineReads, below: readonly string[], key: string): Promise<string[]> {
  const line = [...below, key];
  const recorded = reads.descent[key];
  if (recorded !== undefined) return [...line, ...recorded.line];
  const parent = line.length < LINE_STEPS ? await parentOf(reads, key) : null;
  return parent === null || line.includes(parent) ? line : climbedFrom(reads, line, parent);
}

/**
 * The parent the description of the ticket `key` names, or null when it names none.
 * @param reads the tracker
 * @param key the ticket's key
 */
async function parentOf(reads: LineReads, key: string): Promise<string | null> {
  const ticket = await reads.read(key);
  return parentIn(ticket?.description ?? "");
}

/**
 * `description` with the line of descent under the sentence that says which run found it. PURE.
 * @param description the finding's ticket text
 * @param line the line, nearest first
 */
export function withLine(description: string, line: readonly string[]): string {
  const found = description.matchAll(FOUND_BY).toArray().at(-1);
  if (found === undefined) return description;
  const end = found.index + found[0].length;
  return `${description.slice(0, end)}\n\nLine of descent: ${line.join(", ")}${description.slice(end)}`;
}
