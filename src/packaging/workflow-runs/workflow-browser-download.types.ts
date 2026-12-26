/** A step of a job, with the fields this test checks. */
export type Step = { id?: string; if?: string; run?: string; "timeout-minutes"?: number; "continue-on-error"?: boolean };

/** A workflow file's jobs, each with its steps; a job that calls a reusable workflow has none. */
export type Workflow = { jobs: Record<string, { steps?: Step[] }> };

/** Every workflow of the repository, by its file name. */
export type Workflows = Record<string, Workflow>;

/** A change that breaks the steps of a job, given where its first download is. */
export type Breaking = (steps: Step[], at: number) => unknown;
