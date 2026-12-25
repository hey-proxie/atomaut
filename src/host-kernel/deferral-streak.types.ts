/** Where the deferral streak is kept and how the clock and the boot are read. */
export type StreakSeams = Readonly<{ path: string; now: () => number; bootId: () => string | null }>;

/** What a try learnt of the run of deferrals: when an overdue one began, a fault of the file in words, and whether that fault left this deferral uncounted. */
export type Streak = Readonly<{ overdueSince?: number; fault?: string; unrecorded?: true }>;

/** The run as it is kept in the file: when it began, and the boot it began in. */
export type KeptRun = Readonly<{ since: number; bootId: string | null }>;

/** The run as read from the file, with the fault that kept it from being read, if one did. */
export type KeptRead = { kept?: KeptRun; fault?: string };

/** How a try at the drained reboot ended. */
export type RebootOutcome = "not-needed" | "not-read" | "refused-loop" | "timer-not-stopped" | "starts-not-held" | "deferred" | "reboot-failed" | "rebooted";
