/** One step of a CI job: its name, the action it uses, its script, its condition, and its inputs. */
export interface Step { name?: string; uses?: string; run?: string; if?: string; with?: Record<string, unknown> }

/** One job of a CI workflow: its condition, what it needs, and its steps. */
export interface Job { if?: string; needs?: string[] | string; steps?: Step[] }

/** A parsed CI workflow: what triggers it, and its jobs by name. */
export interface Workflow { on: Record<string, unknown>; jobs: Record<string, Job> }

/** One check of the release-age job and gate: what is wrong in a workflow, or null when nothing is. */
export type ReleaseAgeCheck = (ci: Workflow) => string | null;

/** Edits one job, or removes it when the edit gives none. */
export type JobEdit = (job: Job) => Job | undefined;

/** Edits the script text of one step. */
export type RunEdit = (run: string) => string;
