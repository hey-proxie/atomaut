import type { BranchCiRun } from "../../../src/plugins/contracts/code-host.ts";
import type { AsyncGh } from "../index.types.ts";

/** What the jobs of a run are asked of: the `repository`, the `settled` runs (id to the attempt held) whose jobs are not asked for, and the `gh` that asks. */
export type JobSource = { repository: string; settled: ReadonlyMap<number, number>; gh: AsyncGh };

/** One page's outcome: the whole list, a list that cannot be completed, or more pages to read. */
export type PageStep<Item> = { kind: "whole"; found: Item[] } | { kind: "stuck" } | { kind: "more" };

/** What {@link readBranchCi} is asked besides the repository and the branch: the runs whose jobs are not asked for, and the runner the calls go through. */
export type BranchCiReads = { settled: ReadonlyMap<number, number>; run: AsyncGh };

/** The items of a page of a paged answer, and the total the host says exist. */
export type PageItems<Item> = { total: unknown } & Partial<{ items: Item[] | null }>;

/** One run of the list, without its jobs, with its `run_attempt` as `attempt`. */
export type RunWithoutJobs = Omit<BranchCiRun, "jobs" | "attempt"> & { attempt: number };

/** Picks the items and total of a page of a paged answer, from the parsed answer. */
export type PageItemsOf<Item> = (page: PageAnswer<Item> | null) => PageItems<Item>;

/** One page of a paged list: the API path of the list, and the page number, from 1. */
export type PageRequest = { gh: AsyncGh; path: string; page: number };

/** GitHub's answer to one page of a list of runs or of jobs. */
export type PageAnswer<Item> = { workflow_runs?: Item[]; jobs?: Item[]; total_count?: unknown };

/** A run as the list gives it, before its shape is checked. */
export type ListedRunAnswer = Readonly<{ id?: number; head_branch?: string; head_sha?: string; created_at?: string; status?: string; run_attempt?: number }>;

/** A job as the jobs read gives it, before its shape is checked. */
export type ListedJobAnswer = Readonly<{ started_at?: string; completed_at?: string; labels?: unknown }>;
