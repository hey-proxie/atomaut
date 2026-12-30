// @ts-check
/** One read of the host, waited for no longer than its limit, a failure keeping the last answer. */

import { countMiss,forgetMisses } from "../../../lib/text/misses-in-a-row.ts";
import { log } from "../../pool/pool-state.ts";
import type { HostAlertState } from "../host-alerts.types.ts";
import type { Answer, AttemptOptions,FailedRead, HostRead } from "./bounded-reads.types.ts";

/** The longest any one read of the host is waited for (`deps.hostReadMs` when a test gives another). A `readdir` cannot be cancelled, and the stall of 2026-10-25 was a listing of `/tmp` that did not return: the tick, which waits for the reads, must not wait for ever. */
export const HOST_READ_MS = 5000;

/**
 * Ask one read, and keep `previous` when it fails.
 * @param attempt the read to ask
 * @param attempt.state the board's host alert state
 * @param attempt.name what the read is called, for the log
 * @param attempt.read the read to ask
 * @param attempt.previous the value kept when the read fails
 * @param attempt.ms how long the read is waited for
 */
export async function attempt<T>({ state, name, read, previous, ms }: AttemptOptions<T>): Promise<T> {
  return heldOr(state, await ask(read, ms, name), previous);
}

/**
 * The `answer`'s value, or `previous` when the read failed. A failed read is not an alert either, since the board cannot name what it did not see.
 * @param state the board's host alert state
 * @param answer the read's answer
 * @param previous the value kept when the read failed
 */
export function heldOr<T>(state: HostAlertState, answer: Answer<T>, previous: T): T {
  if ("value" in answer) {
    forgetMisses(state.misses, answer.name);
    return answer.value;
  }
  sayMiss(state, answer);
  return previous;
}

/**
 * Counts one more failure in a row of the read `name` in the board's `state`, and logs what the rule of misses in a row says of it.
 * @param state the board's host alert state
 * @param miss the read that failed
 * @param miss.name what the read is called
 * @param miss.error why it failed
 */
function sayMiss(state: HostAlertState, { name, error }: FailedRead): void {
  const words = `${name} could not be read, so its alert keeps the last answer: ${error}`;
  const { line } = countMiss(state.misses, name, { first: words, again: words });
  if (line !== null) log(line);
}

/** `read`'s answer within `ms`, or why there is none; `name` is what the read is called. Never rejects. */
export async function ask<T>(read: HostRead<T>, ms: number, name: string): Promise<Answer<T>> {
  try {
    return { name, value: await withinMs(read, ms, name) };
  } catch (error) {
    return { name, error: Error.isError(error) ? error.message.split("\n", 1)[0] : String(error) };
  }
}

/**
 * `read`'s answer, or a rejection when it has not answered in `ms`. The read itself is not cancelled; its answer is dropped.
 * @param read the read to wait for
 * @param ms how long to wait, in milliseconds
 * @param what what the read is called, for the rejection
 */
export async function withinMs<T>(read: HostRead<T>, ms: number, what: string): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error(`${what} did not answer in ${ms} ms`)), ms); });
  try {
    return await Promise.race([Promise.try(read), late]);
  } finally {
    clearTimeout(timer);
  }
}
