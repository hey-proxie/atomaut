export interface Job { uses?: string; "timeout-minutes"?: unknown }

export interface Workflow { jobs: Record<string, Job> }

/** The parsed workflows, by file name. */
export type Workflows = Record<string, Workflow>;

/** The workflow file and the job in it that a limit is checked on. */
export interface JobPlace { file: string; job: string }
