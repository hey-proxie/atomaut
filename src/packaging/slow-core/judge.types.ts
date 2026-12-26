import type { RunReadings, RunRequest } from "../../../scripts/slow-core/run.types.ts";

/** What stands in for a run of test files. */
export type StandInRun = (request: RunRequest) => RunReadings;

/** How one check ended, what it said, and the runs it asked for. */
export interface Checked {
  green: boolean;
  said: string;
  asked: string[];
}
