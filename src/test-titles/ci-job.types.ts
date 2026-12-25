/** A step of a workflow job: what it uses, what it runs, and when it runs. */
export interface Step { uses?: string; run?: string; if?: string; with?: Record<string, unknown> }

/** A job of the workflow: its condition, what it needs, and its steps. */
export interface Job { if?: string; needs?: string[] | string; steps?: Step[] }

/** The workflow file: its jobs by name. */
export interface Workflow { jobs: Record<string, Job> }

/** One check of the workflow: what is wrong in it, or `null` when nothing is. */
export type CiCheck = (ci: Workflow) => string | null;

/** Replaces a job with what the edit gives, or removes it when the edit gives none. */
export type JobEdit = (job: Job) => Job | undefined;

/** Edits the text of a step's `run`. */
export type RunEdit = (run: string) => string;
