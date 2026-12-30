// @ts-check
/** module: one attempt of a call: cut at its time, and what it came to */
import type { AttemptFunction, AttemptTold, CallOptions, OnceRequest, OutsideService, Tried } from "../outside-client.types.ts";
import { failureKindOf } from "./failure-kind.ts";
import { attemptTimedOut, SERVICE_NAMES } from "./service-unavailable.ts";

/**
 * What a call ends with: null when it answers, else the error it fails with.
 * @param call the call to wait for
 */
export const failureOf = async (call: Promise<unknown> | undefined): Promise<unknown> => {
  try {
    await call;
    return null;
  } catch (error: unknown) {
    return error;
  }
};

/**
 * Tells `onAttempt`, when the call gave one, what this attempt came to and the wait before the next attempt (`null` when the call ends here).
 * @param told what is told
 * @param told.onAttempt the caller's seam, when it gave one
 * @param told.tried what the attempt came to
 * @param told.failed whether the attempt failed
 * @param told.retry whether the attempt is tried again
 * @param told.waits the waits before the retries, by attempt number
 * @param told.tries how many attempts have been made, counting this one
 */
export function tellAttempt<T>({ onAttempt, tried, failed, retry, waits, tries }: AttemptTold<T>): void {
  onAttempt?.({ failed, failure: tried.failure, kind: tried.kind, threw: tried.threw, retryInMs: retry ? waits[tries] : null });
}

export async function tryOnce<T>(to: OnceRequest<T>): Promise<Tried<T>> {
  try {
    const value = await cut(to.service, to.ms, to.attempt);
    return triedAnswer(to.service, value, to.options);
  } catch (error) {
    return { failure: error, kind: failureKindOf(error), threw: true };
  }
}

function triedAnswer<T>(service: OutsideService, value: T, options: CallOptions<T>): Tried<T> {
  const failure = answerFailure(service, value, options);
  const kind = failure === null ? null : failureKindOf(failure);
  return kind === null || kind === "refused" ? { value, failure: null, kind: null, threw: false } : { value, failure, kind, threw: false };
}

/**
 * Runs `attempt` once, cut at `ms`: it fails even where `attempt` ignores the abort, so a connection that went silent never holds the caller.
 * @param service the service the attempt calls
 * @param ms how long the attempt may take, in ms
 * @param attempt the attempt to run, given the signal that aborts it
 */
async function cut<T>(service: OutsideService, ms: number, attempt: AttemptFunction<T>): Promise<T> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => { controller.abort(); reject(attemptTimedOut(service, ms)); }, ms);
  });
  try {
    return await Promise.race([attempt(controller.signal), late]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * The failure an answer that was not thrown carries, as an error the rule classes: its HTTP status, or its program's exit when that did not succeed. Null for an answer that names neither. PURE.
 * @param service the service that answered
 * @param value the answer an attempt came to
 * @param options how the call reads its answer
 */
function answerFailure<T>(service: OutsideService, value: T, options: CallOptions<T>): Error | null {
  const status = options.statusOf?.(value);
  if (status !== undefined) return Object.assign(new Error(`${SERVICE_NAMES[service]} answered ${status}`), { status });
  const exit = options.exitOf?.(value);
  if (exit === undefined || exit.status === 0) return null;
  return Object.assign(new Error(`${SERVICE_NAMES[service]}: ${exit.stderr.trim().split("\n", 1)[0] || `exit ${exit.status}`}`), { exit });
}
