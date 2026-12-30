// @ts-check
import { codexLimitHelpers } from "../../ticket-mode/review-limits/review-limits.ts";
import { reviewerGate } from "../../ticket-mode/reviewer-port/gate-modules.ts";
import { loadReviewerGate, reviewerRefusal } from "../../ticket-mode/reviewer-port/reviewer-port.ts";
import type { ReviewerHelpers } from "../manifest/reviewer.types.ts";

/** What a process that is not a board says when a reviewer asks for the board's collaborators. */
const NOT_A_BOARD = (): never => {
  throw new Error("the reviewer asked for the board's herdr session, code host and heads, and this process is not a board");
};

/**
 * The helpers of a process that is not a board: the gate's loader, its refusal and its modules. Doctor, onboard and the settings page build a reviewer without starting one, so they get the gate alone, which is cheap: `reviewer-port.ts` imports no gate module until `loadGate` is asked. Kept apart from the board's helpers, so a process that loads a plugin does not also load what the board's reviewer calls.
 */
export const gateHelpers = (): ReviewerHelpers => ({ loadGate: loadReviewerGate, gateRefusal: reviewerRefusal, gate: reviewerGate, board: NOT_A_BOARD, codex: codexLimitHelpers });
