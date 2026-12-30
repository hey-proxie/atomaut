/** A read that may fail or be late without losing the rest of an answer. */
import { failureText } from "../board/board-client.ts";
import type { Settled } from "./settled-reads.types.ts";

/**
 * A read that failed is null, with why, so one route down does not lose the rest of an answer.
 * @param read the read to wait for
 */
export async function settled<T>(read: Promise<T>): Promise<Settled<T>> {
  try {
    return { value: await read, failure: null };
  } catch (error) {
    return { value: null, failure: failureText(error) };
  }
}

/**
 * `read`, or a failure that says the board thread did not answer within `ms`.
 * @param read the read to wait for
 * @param ms the longest wait (ms)
 */
export async function within<T>(read: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_done, fail) => { timer = setTimeout(() => fail(new Error(`no answer within ${ms / 1000} s: the board thread is busy`)), ms); });
  try {
    return await Promise.race([read, late]);
  } finally {
    clearTimeout(timer);
  }
}
