// @ts-check
/** Why a queued run is not starting, as `board_status` and `check_in` say it. PURE. */
import { runStatus, waitNote } from "../ticket-mode/board-view/pull-status-and-notes.ts";
import type { ViewEntry } from "../ticket-mode/board-view/view-types-and-filters.ts";
import { placeWords } from "../ticket-mode/start-order/place-words.ts";
import type { HealthRead, QueueRead } from "./board-reads.types.ts";

/** What a queued run's line says while the board holds every queued run on purpose: the reason itself is printed once, on the Holding line (A11-473). */
export const HELD_BY_BOARD = "held by the board (see Holding)";

/** What a queued run that nothing holds waits for: a slot, or, with one free, the board's next pass. */
export const WAITS_ITS_TURN: readonly string[] = ["waits for a free slot", "waits for the board's next pass"];

/** What the reason is read from: the queue the run is on, the health read (null when it could not be read) and how many slots are free. */
export type QueuedReads = Readonly<{ queue: QueueRead; health: HealthRead | null; free: number }>;

/**
 * Why a queued run is not starting, in the card's words: its place for the next free slot and why, when it can start and the board holds nothing on purpose (HEY-276); what the board's last pass held it for; that the board is paused; its wait note (a blocker, an overlap or a stack, which outlasts a board-wide hold); that the
 * board holds every queued run on purpose; else that it waits for a free slot when none is free, or for the board's next pass when one is (A11-473). PURE.
 * @param entry the queued run
 * @param reads the queue, the health read and the free slots
 */
export function queuedReason(entry: ViewEntry, reads: QueuedReads): string {
  const holding = reads.health?.figures?.runs.holding;
  if (entry.startPlace !== undefined && !holding) return placeWords(entry.startPlace);
  const note = heldNote(entry, reads);
  if (note !== null) return note;
  if (holding) return HELD_BY_BOARD;
  const status = runStatus(entry, reads.queue.entries);
  if (status !== "queued") return status;
  return WAITS_ITS_TURN[reads.free === 0 ? 0 : 1];
}

/**
 * What holds the run itself: the last pass's reason, the pause, or its wait note; null when nothing of its own does. PURE.
 * @param entry the queued run
 * @param reads the queue and the health read
 */
function heldNote(entry: ViewEntry, reads: QueuedReads): string | null {
  const { queue, health } = reads;
  const held = health?.figures?.fill.held.find(({ key }) => key === entry.ticket.key)?.reason;
  return held ?? (queue.paused === true ? "the board is paused" : waitNote(entry, queue.entries));
}
