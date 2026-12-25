export type Step = { name?: string; run?: string; env?: Record<string, string>; shell?: string };

/** A job of `ci.yml`, as far as these tests read it: the shared workflow it uses, and its steps. */
export type Job = { if?: string; name?: string; uses?: string; needs?: string[] | string; permissions?: Record<string, string>; steps?: Step[]; "timeout-minutes"?: number };

export type Workflow = {
  on: Record<string, { types?: string[] } | null>;
  permissions?: Record<string, string>;
  concurrency?: { group?: string; "cancel-in-progress"?: boolean | string };
  jobs: Record<string, Job>;
};

export type RunState = { id: number; status: string; conclusion: string | null; created_at: string };

/** One step of a job as the stand-in `gh` reports it: its name and how it ended. */
export type StepState = { name: string; conclusion: string };

/** One job of a run as the stand-in `gh` reports it. */
export type JobState = { name: string; conclusion: string; steps?: StepState[] };

/** The options of the stand-in `gh`: whether its reads fail with an HTTP 502. */
export type FakeGhOptions = { failApi: boolean };

export type World = {
  /** The ref's answers in order, the last repeating; the first is read before the wait and the last just before a rerun. */
  heads?: string[];
  /** The run list's answers in order, the last repeating. */
  lists?: RunState[][];
  jobs?: JobState[];
  failApi?: boolean;
};
