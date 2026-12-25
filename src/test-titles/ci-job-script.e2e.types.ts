/** A step of the `test-titles` job as the workflow file holds it: its condition, its script and its environment. */
export interface ScriptStep { run?: string; if?: string; env?: Record<string, string> }

/** The workflow file: its jobs by name, each with its steps in order. */
export type ScriptWorkflow = { jobs: Record<string, { steps: ScriptStep[] }> };

/** One run of the job: the event it runs for, and what the stand-in API answers. */
export type ScriptRun = Readonly<{ event?: string; body?: string | null; apiFails?: boolean }>;

/** Whether the job is green, what it printed, and whether it laid the tool out. */
export type JobOutcome = Readonly<{ ok: boolean; out: string; laidOut: boolean }>;

/** Where the job's steps run: the merge checkout, the stand-ins' folder and the runner's scratch folder. */
export type JobRunner = Readonly<{ checkout: string; bin: string; temp: string }>;

/** What one step printed, and whether it passed. */
export type StepOutcome = { ok: boolean; out: string };

/** The merge checkout that the job's runs share, which is made the first time one needs it. */
export type SharedCheckout = { path?: string };
