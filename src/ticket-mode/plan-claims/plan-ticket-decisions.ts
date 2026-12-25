// @ts-check
import { hasDecisionsSection, linesOf, sectionEnd } from "../decisions/ticket-decisions.ts";
import type { Line } from "../decisions/ticket-decisions.types.ts";

const SECTION_HEADING = /^##\s+ticket decisions\b/i;
/** How the defect of a plan that states a conflict with a decision begins. */
const CONFLICT_DEFECT = "the plan conflicts with a decision of the ticket";

/**
 * Whether `defect`, as {@link ticketDecisionsDefect} gave it, is the plan's own statement that it conflicts with a decision: a person's to settle, unlike a missing section, which the planner adds. PURE.
 * @param defect the defect text ticketDecisionsDefect gave
 */
export const isConflictDefect = (defect: string): boolean => defect.startsWith(CONFLICT_DEFECT);

/** A bullet that states a conflict: `Conflicts:` followed by something other than "none". */
const CONFLICTS_BULLET = /^\s*[-*]\s+(?:\*\*)?conflicts:\**\s*(?!(?:none|no|n\/a|nothing)\b)[^\s*]/i;

/**
 * What is wrong with the plan's files, written against the ticket's `description` as the planner read it, or null: the first `Conflicts:` bullet of the plan's `## Ticket decisions`, or that it has no such section. A
 * ticket with no `## Decisions` section has nothing to follow, so any plan passes. Text matching cannot tell that a plan contradicts a decision, so the planner states it in a `## Ticket decisions` section, which the board checks like the plan's other statements of itself, and a plan with a defect is not attached. PURE.
 * @param plans the texts of the plan's files
 * @param description the ticket's description, as the planner read it
 */
export function ticketDecisionsDefect(plans: readonly string[], description: string): string | null {
  if (!hasDecisionsSection(description)) return null;
  const sections = plans.map(sectionLinesOf).filter((lines): lines is string[] => lines !== null);
  if (sections.length === 0) return "the plan has no `## Ticket decisions` section, which the ticket's Decisions require: one bullet for each decision, `Follows:` or `Conflicts:`";
  const conflict = sections.flat().find((line) => CONFLICTS_BULLET.test(line));
  return conflict === undefined ? null : `${CONFLICT_DEFECT}: ${conflict.trim()}`;
}

/**
 * The lines of every `## Ticket decisions` section in `plan`, or null when it has none. PURE.
 * @param plan the text of one plan file
 */
function sectionLinesOf(plan: string): string[] | null {
  const lines = linesOf(plan);
  let at = nextSectionAt(lines, 0);
  if (at === lines.length) return null;
  const found: string[] = [];
  while (at < lines.length) at = pushSectionLines(lines, at, found);
  return found;
}

function pushSectionLines(lines: readonly Line[], at: number, found: string[]): number {
  const end = sectionEnd(lines, at, 2);
  found.push(...lines.slice(at + 1, end).filter(({ fenced }) => !fenced).map(({ text }) => text));
  return nextSectionAt(lines, end);
}

function nextSectionAt(lines: readonly Line[], from: number): number {
  let at = from;
  while (at < lines.length && !isSectionHeading(lines[at])) at += 1;
  return at;
}

function isSectionHeading({ text, fenced }: Line): boolean {
  return !fenced && SECTION_HEADING.test(text);
}
