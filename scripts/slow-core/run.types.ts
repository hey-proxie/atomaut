import type { Mode, Reading } from "./judge.types.ts";

/** Where and how the files of one batch are run. */
export interface RunRequest {
  root: string;
  mode: Mode;
  files: readonly string[];
  /** The one core of the slow run. */
  core: number;
  /** When the run is ended, in `Date.now()` milliseconds. */
  deadline: number;
}

/** What one run said of each of its files, or `null` when it was ended at the deadline. */
export type RunReadings = ReadonlyMap<string, Reading> | null;

/** One file of the runner's JSON report. */
export interface ReportedFile {
  testPath: string;
  status: string;
}
