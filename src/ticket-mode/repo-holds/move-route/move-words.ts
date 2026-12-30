// @ts-check
/** Who the board signs its own move as, and why a ticket of a repository goes to another board. */

import { hasMoved } from "../repository-owner.ts";
import type { Elsewhere } from "../repository-owner.types.ts";

/** Who the board signs its own move as. */
export const BOARD = "the board";

/**
 * Why a ticket of the repository goes to `board`. PURE.
 *
 * @param target the repository
 * @param board the connection that names the board
 */
export const whyMoved = (target: Elsewhere, board: string): string => (hasMoved(target) ? `${target.repo} moved to ${target.movedTo}` : `${target.repo} belongs to ${board}`);
