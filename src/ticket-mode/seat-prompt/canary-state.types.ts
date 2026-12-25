/**
 * One tick's reading of each signal over the span `from`..`to`; `null` is "not read", never zero. `held` (a11ign#5497) is set when the account pause held Claude work at
 * that tick: a stock read in a held hour is the pause's doing, not the norm, so that hour is no baseline.
 */
export type CanarySample = { from: number, to: number, values: Record<string, number | null>, held?: true };

/** What one signal read at a tick says: whether it is degraded, its value before and after, and a detail. */
export type SignalReading = { signal: string, status: "degraded" | "ok" | "unknown", before: number | null, after: number, detail: string };

/** One machinery flag's record: whether it is on, the signals it watches, when it was turned on, its verdict and its readings. */
export type FlagRecord = {
  on: boolean, signals: string[], onAt: number | null, verdict: "watching" | "passed" | "reverted" | null, decidedAt: number | null, readings: SignalReading[], incident: string | null,
};

/** The canary state file: its flags by name, its samples, and its memo. */
export type CanaryState = { flags: Record<string, FlagRecord>, samples: CanarySample[], memo: Record<string, number> };
