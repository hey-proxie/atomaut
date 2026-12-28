// @ts-check
/** The command of a ticket process as its supervisor sees it (HEY-261), from the events of the child that runs it. */
import type { ChildProcess } from "node:child_process";
import { setTimeout as wait } from "node:timers/promises";

import type { Child, Exit } from "./supervisor.types.ts";
import type { CleanDetail, Drain, Watch } from "./watched-child.types.ts";

/**
 * `child` as the supervisor sees it: `drainMs` is how long its last output is waited for, `endOthers` ends everything it started, and `cleanDetail` says what is recorded of an exit of 0. Its end is over once everything it started
 * has ended and its last output has been read.
 */
export function watched(child: ChildProcess, { drainMs, endOthers, cleanDetail }: Watch): Child {
  const drained = new Promise<true>((done) => void child.once("close", () => done(true)));
  const drain = (): Promise<true | null> => within(drained, drainMs);
  const end = async (): Promise<void> => {
    await endOthers();
    await drain();
  };
  return { exitWithin: seenExit(exitOf(child), drain, cleanDetail), end };
}

/**
 * The `exitWithin` of a command whose `exit` is under way. AN EXIT IS SEEN AS SOON AS IT HAPPENS, and only then does an exit of 0 wait to `drain` its last output, which `cleanDetail` then says: a command that has exited is never
 * taken for one that still runs, at its limit or at a health check.
 */
const seenExit = (exit: Promise<Exit>, drain: Drain, cleanDetail: CleanDetail): Child["exitWithin"] => async (ms) => {
  const exited = await within(exit, ms);
  if (!exited?.isClean) return exited;
  await drain();
  return { ...exited, detail: cleanDetail() };
};

/** How `child` ends, or that it never started. */
const exitOf = (child: ChildProcess): Promise<Exit> => new Promise((done) => {
  child.once("error", (error) => done({ isClean: false, detail: `it did not start: ${error.message}` }));
  child.once("exit", (code, signal) => done({ isClean: code === 0, detail: signal === null ? `exit ${code}` : `ended by ${signal}` }));
});

/** What `event` comes to, or null when it has not after `ms`. */
async function within<T>(event: Promise<T>, ms: number): Promise<T | null> {
  const timer = new AbortController();
  const first = await Promise.race([event, lateNull(ms, timer.signal)]);
  timer.abort();
  return first;
}

/**
 * Waits `ms` for the signal's timer, and answers null: when it fires, or when it is aborted first.
 * @param ms how long the timer runs
 * @param signal the signal that gives up the timer
 */
async function lateNull(ms: number, signal: AbortSignal): Promise<null> {
  try {
    await wait(ms, null, { signal });
    return null;
  } catch {
    return null;
  }
}
