/** One step of a workflow job, as the dry-run checks read it. */
export type Step = { name?: string; id?: string; if?: string; uses?: string; run?: string; env?: Record<string, string>; with?: Record<string, unknown>; "working-directory"?: string };

/** One job of a workflow, as the dry-run checks read it. */
export type Job = { needs?: string | string[]; if?: string; permissions?: Record<string, string>; env?: Record<string, string>; outputs?: Record<string, string>; steps?: Step[] };

/** A parsed workflow file, as the dry-run checks read it: its jobs by name. */
export type Workflow = { jobs: Record<string, Job> };

/** An edit that takes a parsed workflow and answers the edited copy. */
export type WorkflowEdit = (workflow: Workflow) => Workflow;

/** An edit that takes a job's steps and answers the edited list. */
export type StepsEdit = (steps: Step[]) => Step[];

/** Whether a step is the one an edit means to change. */
export type StepPredicate = (step: Step) => boolean;

/** A deliberate break of one copy of the workflows: what it is called, which copy it breaks, and the edit that breaks it. */
export type WorkflowMutant = [string, "ci" | "release", WorkflowEdit];
