/** The `env` a workflow, a job or a step may carry, as this test reads it. */
export type Settings = Readonly<{ env?: Record<string, unknown> }>;

/** A workflow file: its own settings, and its jobs with their settings and steps. */
export type Workflow = Settings & Readonly<{ jobs: Record<string, Settings & Readonly<{ steps?: readonly Settings[] }>> }>;

/** A step of a job, with the fields this test checks. */
export type Step = Readonly<{ id?: string; uses?: string; if?: string; with?: unknown; "timeout-minutes"?: number; "continue-on-error"?: boolean }>;

/** A workflow file's jobs, each with its steps. */
export type JobsWithSteps = { jobs: Record<string, { steps?: readonly Step[] }> };
