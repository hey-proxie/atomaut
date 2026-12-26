import type { BranchCiRun } from "../../../src/plugins/contracts/code-host.ts";
import type { AsyncGh } from "../index.types.ts";

/** What the jobs of a run are asked of: the `repository`, the `settled` runs (id to the attempt held) whose jobs are not asked for, and the `gh` that asks. */
export type JobSource = { repository: string; settled: ReadonlyMap<number, number>; gh: AsyncGh };

/** One page's outcome: the whole list, a list that cannot be completed, or more pages to read. */
export type PageStep = { kind: "whole"; found: any[] } | { kind: "stuck" } | { kind: "more" };

/** A job's time as the board reads it: `{ at: null }` for one not yet set, null for one that is no time. */
export type TimeRead = { at: string | null } | null;

/** What {@link readBranchCi} is asked besides the repository and the branch: the runs whose jobs are not asked for, and the runner the calls go through. */
export type BranchCiReads = { settled: ReadonlyMap<number, number>; run: AsyncGh };

/** The items of a page of a paged answer, and the total the host says exist. */
export type PageItems = { items: unknown; total: unknown };

/** One run of the list, without its jobs, with its `run_attempt` as `attempt`. */
export type RunWithoutJobs = Omit<BranchCiRun, "jobs" | "attempt"> & { attempt: number };

/** Picks the items and total of a page of a paged answer, from the parsed answer. */
export type PageItemsOf = (page: any) => PageItems;

/** One page of a paged list: the API path of the list, and the page number, from 1. */
export type PageRequest = { gh: AsyncGh; path: string; page: number };
