// @ts-check
/**
 * A `blocks` link the board has just written to the tracker is known to the board at once (HEY-588): the blocked ticket's blockers are read again, not at the next timer.
 *
 * @module
 */
import type { PoolContext } from "../pool/pool-context.types.ts";
import { log, messageOf, update } from "../pool/pool-state.ts";
import { isSameKey } from "../queue/queue-blocker-wait.ts";
import { recordLinkWritten } from "../queue/queue-start-reads.ts";
import type { BlockersUnread, LinkWrite } from "../queue/queue-start-reads.types.ts";
import { blockersHold } from "../queue/start-reads.ts";
import { noteLinkWritten } from "./link-watch.ts";
import { readBlockersNow } from "./pool-start-reads.ts";

/**
 * Mark the queued run of `write.waiter` as holding blockers that are out of date, and read them again. A ticket with no queued run is read by nothing. Never rejects: the link is made already, so whatever fails here is answered.
 * @param context the pool
 * @param write the link the board made or removed
 * @returns why the blockers could not be read again, or null when they were, or nothing needed reading
 */
export async function rereadBlockers(context: PoolContext, write: LinkWrite): Promise<BlockersUnread | null> {
  try {
    return await markAndRead(context, write);
  } catch (error) {
    return notReadAgain(write, error);
  }
}

/**
 * Say in the log, and answer, why a ticket's blockers were not read again.
 * @param write the link write they were to be read after
 * @param write.waiter the ticket whose blockers were to be read
 * @param error what failed
 */
function notReadAgain({ waiter }: LinkWrite, error: unknown): BlockersUnread {
  const why = messageOf(error).split("\n", 1)[0];
  log(`${waiter}: its blockers could not be read again after a link write (${why})`);
  return { error: why };
}

async function markAndRead(context: PoolContext, write: LinkWrite): Promise<BlockersUnread | null> {
  const queuedRun = () => context.store.get().entries.find((entry) => entry.phase === "queued" && isSameKey(entry.ticket.key, write.waiter));
  const key = queuedRun()?.ticket.key;
  if (key === undefined) return null;
  update(context, (queue) => recordLinkWritten(queue, write));
  noteLinkWritten(context.startReads, write);
  const read = await readBlockersNow(context, key);
  const entry = queuedRun();
  if (entry === undefined || read.includes(key)) return null;
  const failure = entry.blockersFailure;
  return { error: failure?.error ?? "the board's log says why", ...(failure !== undefined && { retryAt: failure.retryAt }), isHeld: blockersHold(entry, { now: context.now() }) !== null };
}
