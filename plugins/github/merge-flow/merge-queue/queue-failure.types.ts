import type { RunJobs } from "../unstarted-jobs.types.ts";

/** One run of a merge group as far as the board reads it. */
export type GroupRun = { id: number; html_url: string; conclusion?: unknown };

/** One run's failed jobs, and whether they are part of the merge group's failure. */
export type ReadRun = RunJobs & Readonly<{ run: GroupRun; isPartOfFailure: boolean }>;
