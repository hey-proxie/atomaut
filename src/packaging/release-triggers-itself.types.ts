/** One step of a job in a workflow file: what it is called, the action it uses, or the shell text it runs. */
export interface WorkflowStep { name?: string; uses?: string; run?: string }

/** One job of a workflow file: its permissions, concurrency, call, inputs, steps and dependencies. */
export interface WorkflowJob { permissions?: Record<string, string> | string; concurrency?: { group?: string; "cancel-in-progress"?: boolean }; uses?: string; with?: Record<string, unknown>; steps?: WorkflowStep[]; needs?: string | string[]; if?: string }

/** A parsed release workflow file: its triggers, its permissions and its jobs by name. */
export interface Workflow { on: unknown; permissions?: Record<string, string> | string; jobs: Record<string, WorkflowJob> }

/** One permissions block as the checks read it: where it sits, its entries, the job it belongs to and the keys it writes. */
export type PermissionBlock = Readonly<{ where: string; perms: WorkflowJob["permissions"]; job: WorkflowJob | undefined; written: Set<string> }>;

/** One named check of a workflow: it gives the problems the workflow has in that property. */
export type PropertyCheck = (workflow: Workflow) => string[];

/** Rewrites the shell text of one step. */
export type RunEdit = (run: string) => string;

/** Rewrites the steps of a job. */
export type StepsEdit = (steps: WorkflowStep[]) => WorkflowStep[];

/** Rewrites a whole workflow into another one. */
export type WorkflowEdit = (workflow: Workflow) => Workflow;
