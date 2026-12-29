import { shownStatus } from "../../../../src/ticket-mode/board-view/pull-status-and-notes/shown-status.ts";
import type { RunStatus } from "../../../../src/ticket-mode/board-view/view-types-and-filters.types.ts";
import type { QueueView } from "../../api/types.ts";
import type { RunEntry } from "../../runs/index.types.ts";
import type { RunBoard } from "../run-detail-model.types.ts";

/**
 * The board of each status. A status with no board of its own takes the closest one: Talking, Waiting, Planning and Reviewing the running board, Checked the Done board. Publishing and Published have the boards
 * the Publish tickets drew (A11-218). Needs you is two boards, told apart by `boardOf`.
 */
const BOARD_OF_STATUS: Readonly<Record<RunStatus, RunBoard | "needs-you">> = {
  "needs-you": "needs-you", talking: "running", working: "running", waiting: "running", planning: "running", reviewing: "running", blocked: "blocked", queued: "queued",
  "awaiting-review": "awaiting", "not-merging": "awaiting", "ready-to-merge": "ready", publishing: "publishing", published: "published", checked: "done", completed: "done", failed: "failed", cancelled: "cancelled",
};

/**
 * The board a run is drawn as: its shown status's. PURE.
 * @param entry the run to draw
 * @param queue the queue the shell read, for its publish run and its entries
 */
export const boardOf = (entry: RunEntry, queue: Pick<QueueView, "publish" | "entries">): RunBoard => boardOfStatus(shownStatus(entry, queue.publish, queue.entries), entry.phase);

/**
 * The board a status is drawn as, and for Needs you the Needs board while the run is live and Handed back once it has finished. PURE.
 * @param status the shown status of the run
 * @param phase the run's phase, which tells a live run from a finished one
 */
export function boardOfStatus(status: RunStatus, phase: string): RunBoard {
  const board = BOARD_OF_STATUS[status];
  if (board !== "needs-you") return board;
  return phase === "finished" ? "handback" : "needs";
}

/**
 * Whether a run is Waiting on the running board: parked on a wait, with nothing at work in it (A11-272).
 * @param entry the run to check
 * @param queue the queue the shell read, for its publish run and its entries
 * @param board the run's board
 */
export const isWaitingOnRunning = (entry: RunEntry, queue: Pick<QueueView, "publish" | "entries">, board: RunBoard): boolean =>
  board === "running" && shownStatus(entry, queue.publish, queue.entries) === "waiting";

/**
 * The board whose icon and status colour the header draws: the run's board, except that a Waiting run takes the Queued board's still ring and quiet colour, since nothing is at work in it (A11-272).
 * @param entry the run to draw
 * @param queue the queue the shell read, for its publish run and its entries
 * @param board the run's board
 */
export const drawnBoardOf = (entry: RunEntry, queue: Pick<QueueView, "publish" | "entries">, board: RunBoard): RunBoard => (isWaitingOnRunning(entry, queue, board) ? "queued" : board);
