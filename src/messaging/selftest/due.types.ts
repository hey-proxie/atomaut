import type { readState } from "./selftest-state.ts";

/** Compares the release a run last passed at with the current one, and names the files that changed between them. */
export type ChangedFilesSeam = (lastPassed: string, current: string) => string[] | null;

/** What the tick needs to decide whether a run is due. */
export type DueInput = { state: ReturnType<typeof readState>; current: string | null; changedFiles: ChangedFilesSeam | undefined; at: number; };

/** The inputs of the decision whether a run is due: the release state and the clock. */
export type DueQuery = { lastPassed: string | null; current: string | null; changedFiles: readonly string[] | null; pending: boolean; lastAttemptAt: number | null; now: number; };

/** Whether a run is due: whether to run, whether the answer cannot change for this version, and why. */
export type DueDecision = { run: boolean; settled: boolean; reason: string; };
