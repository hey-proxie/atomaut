// @ts-check
import { setTimeout as sleep } from "node:timers/promises";

/** The longest a stopping instance waits for its runs to finish starting, in ms: inside the service manager's stop timeouts, systemd's 90 s and launchd's 20 s. */
export const STARTS_WAIT_MS = 15_000;

/** How long an ending instance waits for the workspace closes it asked of herdr, in ms. */
export const CLOSES_WAIT_MS = 5_000;
/** How often the count of starting runs is looked at while waiting, in ms. */
export const STARTS_POLL_MS = 250;

export type StartsWait = Readonly<{
  /** How many runs are starting now. */
  starting: () => number;
  /** Waits `ms`. */
  wait?: (ms: number) => Promise<unknown>;
  now?: () => number;
  limitMs?: number;
}>;

/**
 * Waits until no run is starting, or `limitMs` has passed. Answers how many runs were still starting when it stopped waiting (0: none).
 * A run still starting would be queued again by the next instance, as herdr has no agent to list for it; a wedged loop never gets here.
 * @param given the starting count, the wait, the clock and the limit
 * @param given.starting how many runs are starting now
 * @param given.wait waits the given milliseconds, by a timer
 * @param given.now the clock, in milliseconds
 * @param given.limitMs the longest wait, in milliseconds
 */
export async function untilNoneStarting({ starting, wait = (ms) => sleep(ms), now = Date.now, limitMs = STARTS_WAIT_MS }: StartsWait): Promise<number> {
  const deadline = now() + limitMs;
  for (let left = starting(); left > 0; left = starting()) {
    if (now() >= deadline) return left;
    await wait(STARTS_POLL_MS);
  }
  return 0;
}
