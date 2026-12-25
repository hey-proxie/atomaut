/** What marks a run that crashed on a transient error after its retries were used as one the board starts again once its network calls succeed (A11-399): the earliest time it may start (the pool's clock), and when the board started it again within the window. */
export type CrashRecovery = Readonly<{ notBefore?: number; restarts: readonly number[] }>;

/**
 * Where a run's automatic retries stand (`Entry.crashRetry`): how many the board has made or scheduled, and, while one is scheduled, the time (the pool's clock) it may start. Once the retries are used, a transient crash
 * carries a `recovery` with `notBefore` set, and only that mark makes the run eligible for {@link recoveryDue}: `count` alone is also left by a crash for another reason.
 */
export type CrashRetry = Readonly<{ count: number; retryAt?: number; recovery?: CrashRecovery;
  /** The scheduled retry is the run's one automatic retry after a crash that was not transient (A11-494): it does not count among the {@link CRASH_RETRIES}. */
  fallback?: true }>;

/** The error a crash carries as its `cause`, when it has one. */
export type CauseOf = { cause?: unknown };

/** The error code a crash's cause carries, when it has one. */
export type CodeOf = { code?: unknown };
