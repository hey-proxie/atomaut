/** One step of a job of the arming workflow as the workflow file names it. */
export type Step = { name?: string, id?: string, if?: string, env?: Record<string, string>, run?: string };

/** One job of the arming workflow: its steps in order. */
export type ArmJob = { steps: Step[] };

/** The arming workflow file as the stack-merge tests read it: each job by its name. */
export type ArmWorkflow = { jobs: Record<string, ArmJob> };
