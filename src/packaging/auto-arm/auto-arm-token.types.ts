/** One step of a workflow job as the workflow file spells it: only the fields these tests read. */
export type WorkflowStep = { id?: string, uses?: string, with?: Record<string, string>, env?: Record<string, string>, run?: string };

/** One job of the workflow file: its permissions, when it sets its own, and its steps. */
export type WorkflowJob = { permissions?: Record<string, string>, steps: WorkflowStep[] };

/** The part of the workflow file these tests read: its jobs, by job name. */
export type WorkflowFile = { jobs: Record<string, WorkflowJob> };

/** The workflow file's top-level permissions, as the grant test reads them. */
export type WorkflowGrants = { permissions: Record<string, string> };
