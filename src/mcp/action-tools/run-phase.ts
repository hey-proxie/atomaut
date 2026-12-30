/** Where a run is, as a queue answer of the board has it. */
import { runStatus } from "../../ticket-mode/board-view/pull-status-and-notes/status-and-holds.ts";
import { entryOf } from "../board/board-reads.ts";
import type { QueueRead } from "../board/board-reads.types.ts";

/**
 * The run of `key` as a queue answer has it after an action: its phase and the card's status, or that it left the board. PURE.
 * @param queue the board's queue answer, as the route returned it
 */
export function phaseAfter(queue: unknown, key: string): string {
  const read = queue as QueueRead | null;
  if (read === null || !Array.isArray(read?.entries)) return "";
  const entry = entryOf(read, key);
  return entry === undefined ? `; ${key} is no longer on the board` : `; ${key} is now ${entry.phase} (${runStatus(entry, read.entries)})`;
}

/** The phase of `key`'s run in the board's queue `answer`, or undefined when the answer does not hold it. PURE. */
export function phaseOf(answer: unknown, key: string): string | undefined {
  const read = answer as QueueRead | null;
  return Array.isArray(read?.entries) ? entryOf(read, key)?.phase : undefined;
}
