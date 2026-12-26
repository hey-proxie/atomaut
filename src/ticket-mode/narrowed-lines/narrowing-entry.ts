// @ts-check

/** The entry a narrowing is written as in the ticket's Decisions (HEY-452), and the ticket's text rewritten with it. */
import { hasDecision, withDecision } from "../decisions/answer-decision.ts";
import { unlinked } from "../decisions/board-records.ts";
import { holdsLine } from "./narrowed-lines.ts";
import type { Narrowing } from "./narrowed-lines.types.ts";

/** The name the entry is headed with, as the After-merge moves are, so nobody reads it as a person's decision. */
const WHO = "the planner";

/** What the entry says: the quoted `line`, what it `reads` as and `why`. PURE. */
export const narrowingText = ({ line, reads, why }: Narrowing): string => `The plan narrows "${line}". It reads: "${reads}" Why: ${why}`;

/** Whether the Decisions in `description` hold the entry of `narrowing` already, under any date, so it is neither judged nor written again. PURE. */
export const isWritten = (description: string, narrowing: Narrowing): boolean => hasDecision(unlinked(description), { text: unlinked(narrowingText(narrowing)), who: WHO, date: "" });

/** Those of `narrowings` whose line `description` still holds: a person who edited one away takes its entry with it. PURE. */
export const heldNarrowings = (description: string, narrowings: readonly Narrowing[]): Narrowing[] => narrowings.filter(({ line }) => holdsLine(description, line));

/** Those of `narrowings` that are still to be written on a ticket with `description`. PURE. */
export const unwrittenNarrowings = (description: string, narrowings: readonly Narrowing[]): Narrowing[] =>
  heldNarrowings(description, narrowings).filter((narrowing) => !isWritten(description, narrowing));

/**
 * `description` with an entry under `## Decisions (the planner, <date>)` for each of `narrowings` it does not hold. PURE.
 * @param description the ticket's description
 * @param narrowings the narrowings to record
 * @param date the day, as YYYY-MM-DD
 */
export function withNarrowings(description: string, narrowings: readonly Narrowing[], date: string): string {
  let text = description;
  for (const narrowing of narrowings) {
    if (!isWritten(text, narrowing)) text = withDecision(text, { text: narrowingText(narrowing), who: WHO, date }).description;
  }
  return text;
}
