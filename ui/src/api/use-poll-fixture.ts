/** Helpers the use-poll test files share: scripted reads, fake-time advance and page visibility. */
import { act, renderHook } from "@testing-library/react";
import type { Answer } from "./answer.types.ts";
import { usePoll } from "./use-poll.ts";
import type { PollOptions, PollRead } from "./use-poll.types.ts";
import { type ViewConnection } from "./types.ts";

export const ok = <T,>(data: T): Answer<T> => ({ ok: true, data });
export const fail = (refusal = "no"): Answer<never> => ({ ok: false, status: 500, refusal, unreachable: false });
export const failUnreachable = (refusal: string): Answer<never> => ({ ok: false, status: 500, refusal, unreachable: true });

/** A `read` that stays in flight until `release` answers it, counting how many were started. */
export function held() {
  const state = { started: 0, release: (_answer: Answer<number[]>) => undefined as void };
  const read = () => new Promise<Answer<number[]>>((resolve) => { state.started += 1; state.release = resolve; });
  return { read, state };
}

/** Let the timers run for `ms` of fake time, and the reads they start settle. */
export const advance = (ms: number) => act(async () => { await rstest.advanceTimersByTimeAsync(ms); });

export const seen = (calls: readonly number[], from: number): number[] => calls.map((at) => at - from);

export function setVisibility(state: "visible" | "hidden") {
  Object.defineProperty(document, "visibilityState", { configurable: true, get: () => state });
  document.dispatchEvent(new Event("visibilitychange"));
}

export const LOCAL: ViewConnection = { name: "here", kind: "local" };

/**
 * The hook on a scripted read, its first read settled; `start` is when it began, for `seen`.
 * @param script the answers the read gives, in turn
 */
export async function scriptedPoll<T>(script: readonly Answer<T>[]) {
  const start = Date.now();
  const { read, calls } = scripted(script);
  return { ...(await polling(read)), calls, start };
}

/**
 * Render the hook on `read` and let its first read settle.
 * @param read the read the hook polls
 * @param options the options the hook is rendered with, LOCAL by default
 */
export async function polling<T>(read: PollRead<T>, options?: PollOptions<T>) {
  const rendered = renderHook(() => usePoll(read, options ?? { connection: LOCAL }));
  await advance(0);
  return rendered;
}

/**
 * A `read` that answers in turn, and records when each call was made.
 * @param script the answers, one per read; the last repeats
 */
export function scripted<T>(script: readonly Answer<T>[]) {
  const calls: number[] = [];
  const signals: AbortSignal[] = [];
  const read = async (signal: AbortSignal): Promise<Answer<T>> => {
    signals.push(signal);
    calls.push(Date.now());
    return script[Math.min(calls.length - 1, script.length - 1)];
  };
  return { read, calls, signals };
}

export const answerWith = (status: number, refusal: string): Answer<never> => ({ ok: false, status, refusal, unreachable: false });
export const restart = (): Answer<never> => answerWith(0, "Failed to fetch");

export function focusWindow() {
  globalThis.dispatchEvent(new Event("focus"));
}
