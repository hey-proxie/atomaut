/** One step of a workflow job, as the release dry-run tests read it. */
export interface Step { id?: string; name?: string; if?: string; uses?: string; run?: string; with?: Record<string, unknown> }

/** One job of a workflow, as the release dry-run tests read it. */
export interface Job { permissions?: Record<string, string> | string; env?: Record<string, string>; needs?: string[] | string; steps?: Step[]; uses?: string; with?: Record<string, unknown> }

/** A parsed workflow file: its jobs by name. */
export interface Workflow { jobs: Record<string, Job> }
