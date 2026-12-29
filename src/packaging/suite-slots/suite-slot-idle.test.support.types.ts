import type { ChildProcess } from "node:child_process";

/** How an idle run is started. */
export type IdleRunOptions = {
  /** Its own directory: the slot directory, and where the script and the child's pid are written. */
  directory: string;
  /** Where the run is registered for the cleanup. */
  started: ChildProcess[];
  /** How long each process of the run lives at most, in seconds. */
  lifeSeconds?: number;
  /** Variables over the usual environment of a run. */
  env?: NodeJS.ProcessEnv;
};

/** A run that stops processes for a while: what to stop, for how long, and where to register the helper that resumes them. */
export type StopOptions = {
  pids: readonly number[];
  ms: number;
  started: ChildProcess[];
};
