// @ts-check
/**
 * A filed finding's line of descent (HEY-324): the ticket whose run found it, then that one's, back to a ticket no run found. The filing ledger holds the line of what it filed; for a ticket filed before, the line is read from the
 * sentence `Found by <KEY>'s worker outside its ticket's Region.` of its description.
 */
import type { Descent } from "../ledger.types.ts";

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
export const parentIn = (description: string): string | null => [...description.matchAll(FOUND_BY)].at(-1)?.[1] ?? null;

/** What the walk reads: the ledger's lines, and a ticket's description (null when the tracker has no such ticket). THROWS when the tracker cannot be asked. */
export type LineReads = Readonly<{ descent: Readonly<Record<string, Descent>>; read: (key: string) => Promise<Readonly<{ description: string }> | null> }>;

/**
 * The line of a finding of the run of `runKey`, nearest first: `runKey`, its parent, and so on up.
 * @param reads the ledger's lines and the tracker
 * @param runKey the run's ticket key
 */
export async function lineOf(reads: LineReads, runKey: string): Promise<string[]> {
  const line = [runKey];
  while (line.length < LINE_STEPS && reads.descent[line.at(-1)!] === undefined) {
    if (!(await climbed(reads, line))) break;
  }
  return [...new Set([...line, ...(reads.descent[line.at(-1)!]?.line ?? [])])].slice(0, LINE_STEPS);
}

/**
 * Add to `line` the parent its last ticket's description names, unless it names none or one already in it; answers whether one was added.
 * @param reads the tracker
 * @param line the line so far, which is added to
 */
async function climbed(reads: LineReads, line: string[]): Promise<boolean> {
  const parent = parentIn((await reads.read(line.at(-1)!))?.description ?? "");
  if (parent === null || line.includes(parent)) return false;
  line.push(parent);
  return true;
}

/**
 * `description` with the line of descent under the sentence that says which run found it. PURE.
 * @param description the finding's ticket text
 * @param line the line, nearest first
 */
export function withLine(description: string, line: readonly string[]): string {
  const found = [...description.matchAll(FOUND_BY)].at(-1);
  if (found === undefined) return description;
  const end = found.index + found[0].length;
  return `${description.slice(0, end)}\n\nLine of descent: ${line.join(", ")}${description.slice(end)}`;
}
