// @ts-check
import type { PoolContext } from "../pool/pool-context.types.ts";
import { log, messageOf, update } from "../pool/pool-state.ts";
import { ticketTextRead } from "../queue/queue-held-text.ts";
import { attemptAsync } from "../../lib/attempt.ts";

/** A ticket's text as the tracker answers it. */
type TrackerText = Readonly<{ description: string; updatedAt?: string }>;

/**
 * Read ticket `key` from the tracker of the pool `ctx` and move its run's copy on to it (HEY-207), before a reviewer is briefed from that copy. A tracker that cannot be read does not stop a review: it is said, and the copy stands.
 */
export async function refreshTicketText(ctx: PoolContext, key: string): Promise<void> {
  const read = await attemptAsync(() => currentText(ctx, key));
  if (read.ok && read.value !== undefined) moveCopy(ctx, key, read.value);
  else log(`${key}: its ticket's text could not be refreshed (${read.ok ? "the tracker does not have it" : messageOf(read.error)}), so its reviewer is briefed with the text the run holds`);
}

/** Moves the copy of the run of `key` in `ctx` on to `text`, writing the queue only when the description differs. */
function moveCopy(ctx: PoolContext, key: string, text: TrackerText): void {
  const held = ctx.store.get().entries.find((entry) => entry.ticket.key === key);
  if (held !== undefined && held.ticket.description !== text.description) update(ctx, (queue) => ticketTextRead(queue, key, text));
}

/** Ticket `key`'s text as the tracker of `ctx` holds it now, through `texts` where the source has it, or undefined when it has no such ticket. */
export async function currentText(ctx: PoolContext, key: string): Promise<TrackerText | undefined> {
  const { source } = ctx;
  if (source.texts !== undefined) return (await source.texts([key])).get(key);
  return (await source.read(key)) ?? undefined;
}
