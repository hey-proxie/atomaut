// @ts-check
/**
 * A moved line: why it cannot be met before merge, the words it carries under After merge and in the Decisions, and how it is known again.
 */

import type { Move } from "../after-merge-move.types.ts";

/**
 * Why a line cannot be met before merge, by the id the planner names it with, in the words the ticket is written with. A line that needs a release, a person's machine or anything a worker cannot reach cannot be met by any branch: left under Before merge, the reviewer blocks the pull request on it and the card goes to a person, who has nothing to decide.
 */
export const MOVE_REASONS = {
  release: "needs a published release",
  machine: "needs a person's own machine",
  unreachable: "needs something a worker cannot reach",
} as const;

/** The id of one of {@link MOVE_REASONS}. */
export type MoveReason = keyof typeof MOVE_REASONS;

/** The words a moved line carries after its owner, which also mark it as moved. */
const MOVED_MARK = "after merge (moved by the planner:";

/**
 * The line without the full stop it ends with, so the owner's sentence follows it. PURE.
 *
 * @param line the Before-merge line
 */
const sentenceOf = (line: string): string => line.trim().replace(/\.$/, "");

/** Whether `afterMerge`, a line of a ticket's After-merge part, is one the board moved there, which names who runs it. PURE. */
export const isBoardMoved = (afterMerge: string): boolean => afterMerge.includes(MOVED_MARK);

/** Whether `afterMerge`, a line of a ticket's After-merge part, is the Before-merge `line` as the board moved it (A11-277 matches a plan's quote of the line it moved by this). PURE. */
export const isMovedLine = (afterMerge: string, line: string): boolean => afterMerge.startsWith(`${sentenceOf(line)}. `) && isBoardMoved(afterMerge);

/**
 * A moved line as the ticket's After-merge part holds it: in A11-173's form, `<line>. <who>, after merge ...`, so the After-merge checks list reads who runs it. PURE.
 *
 * @param move the move the board writes
 * @param move.line the Before-merge line as the ticket words it
 * @param move.reason the reason id
 * @param move.who who runs the line after merge
 */
export const movedLine = ({ line, reason, who }: Move): string => `${sentenceOf(line)}. ${who}, ${MOVED_MARK} it ${MOVE_REASONS[reason]}).`;

/**
 * The Decisions bullet that records a move. The board writes it from fixed words, since the one agent-written text the Decisions hold is the deciding agent's reason. PURE.
 *
 * @param move the move the bullet records
 * @param move.line the Before-merge line as the ticket words it
 * @param move.reason the reason id
 * @param move.who who runs the line after merge
 */
export const decisionLine = ({ line, reason, who }: Move): string => `* **${line}** is an After-merge check, run by ${who}: it ${MOVE_REASONS[reason]}. Reviewers do not block a pull request on it.`;
