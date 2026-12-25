import type { AttemptAsyncWork, Attempted, AttemptWork } from "./attempt.types.ts";

/** Runs `work` and returns its value, or what it threw, as an `Attempted`. Nothing it throws escapes. */
export function attempt<T>(work: AttemptWork<T>): Attempted<T> {
  try {
    return { ok: true, value: work() };
  } catch (error) {
    return { ok: false, error };
  }
}

/** Awaits `work` and returns its value, or what it threw or rejected with, as an `Attempted`. Nothing it throws escapes. */
export async function attemptAsync<T>(work: AttemptAsyncWork<T>): Promise<Attempted<T>> {
  try {
    return { ok: true, value: await work() };
  } catch (error) {
    return { ok: false, error };
  }
}

/** The message of `error`, what was thrown: an `Error`'s `message`, or anything else as a string. */
export function messageOf(error: unknown): string {
  return Error.isError(error) ? error.message : String(error);
}
