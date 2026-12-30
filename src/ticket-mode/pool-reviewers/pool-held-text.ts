// @ts-check
import { attemptAsync } from "../../lib/attempt.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { log, messageOf, update } from "../pool/pool-state.ts";
import { ticketTextRead } from "../queue/ticket-reads/queue-held-text.ts";
import type { TrackerText } from "./pool-held-text.types.ts";


/**
 * Read ticket `key` from the tracker of the pool `ctx` and move its run's copy on to it (HEY-207), before a reviewer is briefed from that copy. A tracker that cannot be read does not stop a review: it is said, and the copy stands.
  * @param context The pool context.
 */
export async function refreshTicketText(context: PoolContext, key: string): Promise<void> {
  const read = await attemptAsync(() => currentText(context, key));
  if (read.ok && read.value !== undefined) moveCopy(context, key, read.value);
  else log(`${key}: its ticket's text could not be refreshed (${read.ok ? "the tracker does not have it" : messageOf(read.error)}), so its reviewer is briefed with the text the run holds`);
}

/**
 * Moves the copy of the run of `key` in `ctx` on to `text`, writing the queue only when the description differs.
 * @param context The pool context.
 */
function moveCopy(context: PoolContext, key: string, text: TrackerText): void {
  const held = context.store.get().entries.find((entry) => entry.ticket.key === key);
  if (held !== undefined && held.ticket.description !== text.description) update(context, (queue) => ticketTextRead(queue, key, { ...text, updatedAt: text.updatedAt ?? null }));
}

/**
 * Ticket `key`'s text as the tracker of `ctx` holds it now, through `texts` where the source has it, or undefined when it has no such ticket.
 * @param context The pool context.
 */
export async function currentText(context: PoolContext, key: string): Promise<TrackerText | undefined> {
  const { source } = context;
  if (source.texts !== undefined) {
    const texts = await source.texts([key]);
    return texts.get(key);
  }
  return (await source.read(key)) ?? undefined;
}
