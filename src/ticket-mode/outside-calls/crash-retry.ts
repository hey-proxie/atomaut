// @ts-check

import { isTransient } from "./attach-retry.ts";
import type { CauseOf, CodeOf, CrashRecovery, CrashRetry } from "./crash-retry.types.ts";

/** How many times the board starts a run again by itself after it crashed on a transient error: the run then reads Failed, with its reason. */
export const CRASH_RETRIES = 2;

/** How long the board waits after the first crash, and after the second, before it starts the run again, in milliseconds: 30 s, then 2 min. */
const FIRST_WAIT_MS = 30_000;
const SECOND_WAIT_MS = 120_000;
const CRASH_WAITS_MS: readonly number[] = [FIRST_WAIT_MS, SECOND_WAIT_MS];

/** How long the board waits after each crash past the retry cap before it may start the run again, in milliseconds: 10 min, 30 min, then 2 h for every crash after (A11-399). A11-231's three crashes spanned 2 h 16 min, so the 30 s and 2 min waits are too short to outlast an outage. */
const RECOVERY_WAITS_MS: readonly number[] = [600_000, 1_800_000, 7_200_000];

/** How many times the board starts a run again by itself once its retries are used, in any {@link RECOVERY_WINDOW_MS}. */
export const RECOVERY_RESTARTS = 3;

/** The rolling window the {@link RECOVERY_RESTARTS} are counted in, in milliseconds: 24 h. A rolling window has no burst around midnight UTC. */
export const RECOVERY_WINDOW_MS = 86_400_000;

/**
 * The code carried by the error under `error` (`TypeError("fetch failed")` puts the network's reason in its `cause`): `ECONNRESET`, `UND_ERR_SOCKET` and the like; undefined when `error` has no such cause. An error's own `code` is not read: it is the message's. PURE.
 * @param error the error the run crashed on
 */
export function causeCodeOf(error: unknown): string | undefined {
  const cause = (error as CauseOf | null | undefined)?.cause;
  const code = (cause as CodeOf | null | undefined)?.code;
  return typeof code === "string" ? code : undefined;
}

/** The restarts of `recovery` that are still inside the window at `now`. PURE. */
export const recentRestarts = (recovery: CrashRecovery | undefined, now: number): readonly number[] => (recovery?.restarts ?? []).filter((at) => at > now - RECOVERY_WINDOW_MS);

/**
 * Where a run's retries stand after it crashed on `error` at `now`, given where they stood (`prior`). A transient error ({@link isTransient}: `fetch failed`, a reset, a timeout, a DNS failure, an undici socket error, a 5xx) with a retry left
 * schedules the next one after its back-off. A transient one once {@link CRASH_RETRIES} are used carries a recovery ({@link CrashRecovery}), which the board starts it again on once its network calls succeed. Any other error schedules
 * nothing: the run stays crashed, unless the caller gives it its one automatic retry ({@link fallbackRetry}). Undefined when the run has had no retry and gets none. PURE.
 * @param error the error the run crashed on
 * @param prior where the run's retries stood before the crash
 * @param now the time of the crash, on the pool's clock
 */
export function crashRetryAfter(error: unknown, prior: CrashRetry | undefined, now: number): CrashRetry | undefined {
  const count = prior?.count ?? 0;
  if (!isTransient(error)) return prior === undefined ? undefined : { count };
  if (count >= CRASH_RETRIES) return { count, recovery: recoveryAfter(prior?.recovery, now) };
  return { count: count + 1, retryAt: now + CRASH_WAITS_MS[count] };
}

/**
 * The one automatic retry a run that crashed at `now` for a reason that is not transient gets (A11-494): after the first back-off, with the count of `prior` unchanged, so the transient schedule ({@link CRASH_RETRIES}, then
 * recovery) stays whole. PURE.
 */
export const fallbackRetry = (prior: CrashRetry | undefined, now: number): CrashRetry => ({ count: prior?.count ?? 0, retryAt: now + FIRST_WAIT_MS, fallback: true });

/**
 * The recovery a transient crash at `now` leaves: it may start again after the back-off the restarts of the window set. PURE.
 * @param prior the recovery the run carried before this crash, if any
 * @param now the time of the crash, on the pool's clock
 */
function recoveryAfter(prior: CrashRecovery | undefined, now: number): CrashRecovery {
  const restarts = recentRestarts(prior, now);
  return { notBefore: now + RECOVERY_WAITS_MS[Math.min(restarts.length, RECOVERY_WAITS_MS.length - 1)], restarts };
}

/**
 * Whether a crashed run's scheduled retry is due at `now`. PURE.
 * @param retry where the run's automatic retries stand
 * @param now the time now, on the pool's clock
 */
export const isRetryDue = (retry: CrashRetry, now: number): boolean => retry.retryAt !== undefined && retry.retryAt <= now;

/**
 * Whether a crashed run's recovery has passed its earliest start at `now`. PURE.
 * @param retry where the run's automatic retries stand
 * @param now the time now, on the pool's clock
 */
export const isRecoveryDue = (retry: CrashRetry, now: number): boolean => retry.recovery?.notBefore !== undefined && retry.recovery.notBefore <= now;

/**
 * The time the day's bound next leaves a restart free: undefined when one is free at `now`, else when the oldest restart in the window ages out. PURE.
 * @param recovery the run's recovery, if it has one
 * @param now the time now, on the pool's clock
 */
export function restartFreeAt(recovery: CrashRecovery | undefined, now: number): number | undefined {
  const restarts = recentRestarts(recovery, now);
  return restarts.length < RECOVERY_RESTARTS ? undefined : Math.min(...restarts) + RECOVERY_WINDOW_MS;
}
