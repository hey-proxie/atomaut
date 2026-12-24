// @ts-check
/** This module is pure: it reads the plan's text and does nothing else. */
import { linesOf, sectionEnd } from "../decisions/ticket-decisions.ts";

/** A heading of level 2 to 4 that opens one of the plan's two decision sections: the group is the hashes, which give its level. */
const DECISION_SECTION = /^(#{2,4})\s+(?:key decisions|decisions made without a person)\b/i;
/** The line that opens the block of behaviour decisions the planner settled. */
const BEHAVIOUR_BLOCK = /^\s*\*\*Behaviour:\*\*\s*settled by the planner\s*$/;
/** The level that ends a block at the next heading of any level. */
const ANY_HEADING_LEVEL = 6;

type Lines = ReturnType<typeof linesOf>;

/**
 * The decisions a plan records, as the plan words them, or null when it records none: every `## Key decisions` and `## Decisions made without a person` section, heading included and running to the next heading of its own level or a
 * higher one, and every `**Behaviour:** settled by the planner` block, running to the next heading. Each comes once, in the order the plan has them, apart by a blank line. PURE.
 * The plan is where a planner settles what the ticket left open, so a reviewer that re-raises a point the plan decided sends the chairman a question the planner already answered. The ticket's own decisions, from `decisionsOf`, win where the two differ.
 * @param plan the plan's text, as written
 */
export function planDecisionsOf(plan: string): string | null {
  const once = [...new Set(decisionBlocksOf(linesOf(plan)))];
  return once.length === 0 ? null : once.join("\n\n");
}

/**
 * The decision blocks of the plan's lines, each as the plan words it, in order and not yet de-duplicated. PURE.
 * @param lines the plan's lines
 */
function decisionBlocksOf(lines: Lines): string[] {
  const quoted: string[] = [];
  let at = 0;
  while (at < lines.length) {
    const block = decisionBlockAt(lines, at);
    if (block === null) at += 1;
    else at = quoteBlockInto(quoted, block);
  }
  return quoted;
}

function quoteBlockInto(quoted: string[], block: Readonly<{ text: string; end: number }>): number {
  quoted.push(block.text);
  return block.end;
}

/**
 * The decision block that opens at line `at`, as the plan words it, with the line it ends before, or null when no decision block opens there. PURE.
 * @param lines the plan's lines
 * @param at the index of the line that may open a block
 */
function decisionBlockAt(lines: Lines, at: number): Readonly<{ text: string; end: number }> | null {
  const { text, fenced } = lines[at];
  const level = fenced ? null : decisionLevel(text);
  if (level === null) return null;
  const end = sectionEnd(lines, at, level);
  return { text: lines.slice(at, end).map((line) => line.text).join("\n").trim(), end };
}

/**
 * The level at which the decision block that `text` opens ends, or null when `text` opens none: a decision section ends at a heading of its own level or higher, the behaviour block at any heading. PURE.
 * @param text one line of the plan, as written
 */
function decisionLevel(text: string): number | null {
  const section = DECISION_SECTION.exec(text);
  if (section !== null) return section[1].length;
  return BEHAVIOUR_BLOCK.test(text) ? ANY_HEADING_LEVEL : null;
}
