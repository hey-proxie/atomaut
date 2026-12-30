// @ts-check
/**
 * The tickets a run filed, added to the queue when its request asked for that (A11-420).
 */

import type { PoolContext } from "../../pool/pool-context.types.ts";
import type { PoolDependencies } from "../../pool/pool-seams.types.ts";
import { isWriterAgentRunning, messageOf } from "../../pool/pool-state.ts";
import { notQueued } from "../../queue/queue-after-writing.ts";
import type { AfterWriting } from "../../queue/queue-after-writing.types.ts";
import type { AddTicketsRequest, QueueAfterWritingRequest, QueueKeysRequest } from "./queue-after-writing.types.ts";

/**
 * Queue the tickets a run filed, when its request asked for that (A11-420), all or nothing: a run that did not end cleanly, or filed a ticket the board could not read back, queues
 * none, and the record says why. The queue's refusal, or its throw, is recorded the same way, since the tickets are filed whatever happens here: the run still ends done. Undefined
 * for a run whose request did not ask, which keeps its tickets in the backlog, and for one stopped already, whose stop recorded it. `tickets` are in the order the run made them. A
 * stop that arrives while the tracker is read is asked again just before the add, so a stopped run queues none.
 * @param context the pool
 * @param ending the run that ended, the tickets it made and why it failed
 * @param ending.run the run that ended
 * @param ending.tickets the tickets it made, in the order it made them
 * @param ending.failure why the run failed, or an empty string when it did not
 */
export async function queueAfterWriting(context: PoolContext, { run, tickets, failure }: QueueAfterWritingRequest): Promise<AfterWriting | undefined> {
  const after = run.queueAfter;
  if (after === undefined) return undefined;
  if (failure !== "") return notQueued(`the run ended with a problem (${failure})`);
  const unread = tickets.find(({ url }) => url === null);
  if (unread !== undefined) return notQueued(`${unread.key} could not be read back from the tracker`);
  if (tickets.length === 0) return { queued: 0 };
  return addTickets(context, { run, keys: tickets.map(({ key }) => key), after });
}

/**
 * Add the keys of a run's tickets to the queue, when the run is still running and the board can queue them.
 * @param context the pool
 * @param adding the run, the ticket keys and the queueing it asks for
 * @param adding.run the run that ended
 * @param adding.keys the keys of its tickets, in the order it made them
 * @param adding.after how the tickets are queued
 */
async function addTickets(context: PoolContext, { run, keys, after }: AddTicketsRequest): Promise<AfterWriting | undefined> {
  const { queueWritten } = context.deps;
  if (queueWritten === undefined) return notQueued("this board cannot queue a request's tickets");
  const isStillRunning = (): boolean => isWriterAgentRunning(context, run.id);
  if (!isStillRunning()) return undefined;
  return queueKeys(queueWritten, { keys, after, isStillRunning });
}

/**
 * The queue's answer to the add of `keys`: how many it queued, or why it did not. A throw is said the same way.
 * @param queueWritten the board's way to queue written tickets
 * @param adding the keys, the queueing and the check that the run is still running
 * @param adding.keys the keys of the tickets to queue
 * @param adding.after how the tickets are queued
 * @param adding.isStillRunning asked again by the queue before it adds them
 */
async function queueKeys(queueWritten: NonNullable<PoolDependencies["queueWritten"]>, { keys, after, isStillRunning }: QueueKeysRequest): Promise<AfterWriting> {
  try {
    const result = await queueWritten(keys, after, isStillRunning);
    return "refused" in result ? notQueued(result.refused) : { queued: result.queued };
  } catch (error) {
    return notQueued(`could not add them to the queue: ${messageOf(error).split("\n", 1)[0]}`);
  }
}
