import { backOff } from "./back-off.ts";
import { PollConflictError } from "./conflict-error.ts";
import { answererFor, handleBatch, performerFor } from "./handle-batch.ts";
import type { HandlerParts } from "./handle-batch.types.ts";
import { hearingOn } from "./hearing.ts";
import type { Hearing } from "./hearing.types.ts";
import type { Cursor, LoopState, PartsOptions, Polling, RunListenerOptions } from "./listener.types.ts";
import type { Batch } from "./long-poll.types.ts";
import { lostPoll } from "./lost-poll.ts";

/**
 * THE LISTENER'S LOOP. Returns when `signal` aborts; throws `PollConflictError` on a 409 and whatever the ledger or offset file throws
 * that cannot be retried past. Every other failure of a poll is waited out on `sleep` (the injected clock) and retried.
 * A poll counts as a success only once its batch is handled and its offset kept, so a ledger that cannot be written keeps backing off.
 * @param given the listener's options, with the provider it polls
 * @param given.provider the provider the listener polls
 * @param given.inbound the core's inbound handler
 * @param given.offsets where the offset is kept
 * @param given.chairman the chairman's user and chat
 * @param given.onForward called with each forwarded message
 * @param given.sleep the wait used between retries
 * @param given.signal aborts the loop
 * @param given.log where log lines go
 * @param given.now the clock the time without a good poll is measured on
 */
export async function runListener({ provider, inbound, offsets, chairman, onForward = () => {}, sleep, signal, log = () => {}, now = Date.now }: RunListenerOptions): Promise<void> {
  const polling: Polling = { provider, offsets, parts: partsFor({ provider, inbound, chairman, onForward, log }), signal };
  await listenLoop({ polling, cursor: offsets.read(), log, sleep, hearing: hearingOn(now, log) });
}

function partsFor({ provider, inbound, chairman, onForward, log }: PartsOptions): HandlerParts {
  return { inbound, answer: answererFor({ provider, chairman, log }), perform: performerFor({ provider, chairman, onForward, log }) };
}

async function listenLoop({ polling, cursor, log, sleep, hearing }: LoopState): Promise<void> {
  let current = cursor;
  let waited: number | null = null;
  while (polling.signal?.aborted !== true) {
    try {
      current = await heardPoll(polling, current, hearing);
      waited = null;
    } catch (error) {
      waited = await backOff(error, waited, { log, sleep, hearing });
    }
  }
}

/** One poll from `cursor` through `polling`, which `hearing` is told of when it answers, and its batch handled. A conflict is thrown as it is. */
async function heardPoll(polling: Polling, cursor: Cursor, hearing: Hearing): Promise<Cursor> {
  const batch = await pollOrLost(polling, cursor);
  hearing.good();
  return handleAndKeep(polling, cursor, batch);
}

/**
 * One poll through `polling`: its failure is a lost poll, except a conflict, which is thrown as it is.
 * @param polling the listener's state, with the provider it polls
 * @param cursor the offset to ask from
 */
async function pollOrLost(polling: Polling, cursor: Cursor): Promise<Batch> {
  try {
    return await polling.provider.poll(cursor, polling.signal);
  } catch (error) {
    throw error instanceof PollConflictError ? error : lostPoll(error);
  }
}

/**
 * The `batch` polled from `cursor`, handled by `parts` and its offset kept in `offsets`: returns the cursor to ask from next.
 * The offset is written after the batch, never before: a crash in between re-asks for the same updates, and the core's dedupe turns that replay into `replayed`, which does nothing.
 * The offset is only the optimisation; the ledger is the memory.
 * @param given the loop's state: the offset file and the batch's handlers
 * @param given.offsets where the offset is kept
 * @param given.parts the handlers each update goes through
 * @param cursor the offset the batch was asked from
 * @param batch the polled batch
 */
async function handleAndKeep({ offsets, parts }: Polling, cursor: Cursor, batch: Batch): Promise<Cursor> {
  await handleBatch(batch.updates, parts);
  if (batch.cursor !== undefined && batch.cursor !== cursor) offsets.write(batch.cursor);
  return batch.cursor;
}
