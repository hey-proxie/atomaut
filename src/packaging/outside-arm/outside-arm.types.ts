/** The exit status and the text a command printed, as a run of it in this process ends. */
export type RanCommand = { status: number; stdout: string; stderr: string };

/** The entry point of a command, which the test runs in this process. */
export type CommandEntry = () => unknown;

/** One step of a job in the auto-arm workflow, as the test reads it. */
export type WorkflowStep = { name?: string; id?: string; if?: string; uses?: string; run?: string; with?: Record<string, string>; env?: Record<string, string> };

/** One job of the auto-arm workflow, as the test reads it: its condition, its permissions and its steps. */
export type WorkflowJob = { if?: string; permissions?: Record<string, string>; steps: WorkflowStep[] };

/** The auto-arm workflow file, as the test reads it: its triggers and its jobs. */
export type WorkflowFile = { on: Record<string, unknown>; jobs: Record<string, WorkflowJob> };

/** A test of one workflow step: whether the step is the one it looks for. */
export type StepMatch = (step: WorkflowStep) => boolean;
