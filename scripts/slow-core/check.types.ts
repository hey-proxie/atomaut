import type { Mode } from "./judge.types.ts";
import type { RunReadings, RunRequest } from "./run.types.ts";

/** What the check needs. */
export interface CheckRequest {
  root: string;
  files: readonly string[];
  /** The files that keep their programs ending on time. */
  onTime: ReadonlySet<string>;
  core: number;
  /** How long the test runs may take together, in milliseconds. */
  budgetMs: number;
  run: (request: RunRequest) => Promise<RunReadings>;
  say: (line: string) => void;
}

/** The files run together, and when their runs are ended. */
export interface Batch {
  files: readonly string[];
  deadline: number;
}

/** One of the runs of a batch. */
export interface BatchRun extends Batch {
  mode: Mode;
}
