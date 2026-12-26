/** One step of the arming job as the workflow file names it: its environment and its shell text. */
export type Step = { env?: Record<string, string>; run?: string };

/** The workflow file as the arming tests read it: each job with its steps. */
export type ArmWorkflow = { jobs: Record<string, { steps: Step[] }> };
