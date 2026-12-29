/** One step of a GitHub Actions job, as far as the tests of this repository's workflows read it. */
export type WorkflowStep = { id?: string; name?: string; if?: string; uses?: string; run?: string; with?: Record<string, string>; env?: Record<string, string> };

/** One job of a workflow. */
export type WorkflowJob = { if?: string; needs?: string[]; permissions?: Record<string, string>; env?: Record<string, string | number>; "timeout-minutes"?: number; strategy?: { matrix: Record<string, unknown> }; steps: WorkflowStep[] };

/** A parsed workflow file. */
export type WorkflowFile = { on: Record<string, unknown>; env?: Record<string, string | number>; permissions?: Record<string, string>; jobs: Record<string, WorkflowJob> };
