// @ts-check
/** The command of a ticket process as its supervisor sees it (HEY-261), from the events of the child that runs it. */
import type { ChildProcess } from "node:child_process";
import { setTimeout as wait } from "node:timers/promises";
import type { Child, Exit } from "./supervisor.ts";

/** What watching a command needs besides the command: how long its last output is waited for, how everything it started is ended, and what is said of an exit of 0. */
export type Watch = Readonly<{ drainMs: number; endOthers: () => Promise<void>; cleanDetail: () => string }>;

/**
 * `child` as the supervisor sees it, watched by `watch`. Its end is over once everything it started has ended and its last output has been read.
 *
 * AN EXIT IS SEEN AS SOON AS IT HAPPENS, and only then is the last output of an exit of 0 waited for: a command that has exited is never taken for one that still runs, at its limit or at a health check.
 */
export function watched(child: ChildProcess, { drainMs, endOthers, cleanDetail }: Watch): Child {
  const exit = exitOf(child);
  const drained = new Promise<true>((done) => void child.once("close", () => done(true)));
  const exitWithin = async (ms: number): Promise<Exit | null> => {
    const exited = await within(exit, ms);
    if (!exited?.isClean) return exited;
    await within(drained, drainMs);
    return { ...exited, detail: cleanDetail() };
  };
  const end = async (): Promise<void> => {
    await endOthers();
    await within(drained, drainMs);
  };
  return { exitWithin, end };
}

/** How `child` ends, or that it never started. */
const exitOf = (child: ChildProcess): Promise<Exit> => new Promise((done) => {
  child.once("error", (err) => done({ isClean: false, detail: `it did not start: ${err.message}` }));
  child.once("exit", (code, signal) => done({ isClean: code === 0, detail: signal === null ? `exit ${code}` : `ended by ${signal}` }));
});

/** What `event` comes to, or null when it has not after `ms`. */
async function within<T>(event: Promise<T>, ms: number): Promise<T | null> {
  const timer = new AbortController();
  const late = wait(ms, null, { signal: timer.signal }).catch(() => null);
  const first = await Promise.race([event, late]);
  timer.abort();
  return first;
}
