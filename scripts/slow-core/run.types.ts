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

/** What one run said of each of its files, or that it was ended at the deadline. */
export type RunReadings = Finished | "ended at the deadline";

/** What a run that ended by itself said of each of its files. */
export type Finished = ReadonlyMap<string, Reading>;

/** One file of the runner's JSON report. */
export interface ReportedFile {
  testPath: string;
  status: string;
}

/** Undoes a registration. */
export type Forget = () => void;

/** What one run has to itself. */
export interface Prepared {
  report: string;
  tidy: () => void;
}
