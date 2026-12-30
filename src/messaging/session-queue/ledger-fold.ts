/**
 * What the delivery ledger says has happened to the queue: which asks were taken or done, and when the chairman's session last read it.
 */

import type { LedgerLine } from "../ledger/ledger.types.ts";
import type { AskState, StatusInput } from "../session-queue.types.ts";

/** The ledger's direction for what happens to an ask, and for a read of the queue. */
export const QUEUE_DIRECTION = "queue";

/**
 * The liaison's status line. It never says the session is up, because that is not observable: it says what the file and the ledger show.
 * @param input the asks and the ledger lines the status is read from
 * @param input.asks every ask in the queue file
 * @param input.lines the delivery ledger lines
 */
export function statusLine({ asks, lines }: StatusInput): string {
  const seen = outcomes(lines);
  const open = asks.filter((ask) => (seen.get(ask.id)?.done ?? null) === null);
  const read = lastRead(lines);
  const count = `${open.length} open`;
  if (read === null) return `${count}; the chairman's session has never read the queue`;
  return open.some((ask) => Date.parse(ask.askedAt) > Date.parse(read)) ? `${count}; not read since ${read}` : `${count}; last read ${read}`;
}

/**
 * What has happened to each ask, folded from the ledger. Take and done are ledger lines with no key, so the notification fold never reads them, and the queue file is never rewritten while the chairman's session reads it.
 * @param lines the ledger lines, queue lines among them
 */
export function outcomes(lines: LedgerLine[]): Map<string, AskState> {
  const folded = new Map<string, AskState>();
  for (const line of lines) {
    if (line.direction === QUEUE_DIRECTION && typeof line.id === "string") folded.set(line.id, stateAfter(folded.get(line.id) ?? { taken: false, done: null }, line));
  }
  return folded;
}

function stateAfter(state: AskState, line: LedgerLine): AskState {
  return { taken: state.taken || line.op === "take", done: line.op === "done" ? line : state.done };
}

/**
 * When the chairman's session last ran `list` or `take`, or null if it never has.
 * @param lines the delivery ledger lines
 */
export function lastRead(lines: LedgerLine[]): string | null {
  const reads = lines.filter((line) => line.direction === QUEUE_DIRECTION && line.op === "read");
  return reads.length === 0 ? null : reads.at(-1)?.ts ?? null;
}
