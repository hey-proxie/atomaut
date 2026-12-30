import type { RowsRun } from "../../../../../src/plugins/contracts/code-host-rows/record-shapes.types.ts";

/** The arguments of a read about one commit of a repository, and the executor that asks. */
export type CommitArguments = { repo: string; commit: string; run: RowsRun };

/** One check run of a commit, with the summary its check gave. */
export type CheckRunSummary = { id: number; name: string; summary: unknown };

/** The request that lists the `merge_group` runs of a repository, and whether each run's conclusion is read. */
export type MergeGroupRunsRequest = { repo: string; withConclusion: boolean; run: RowsRun };

/** A `merge_group` workflow run, with its conclusion when the read asked for it. */
export type MergeGroupRun = { id: number; head_branch: string; conclusion?: string; created_at: string };

/** The request that lists the jobs of one workflow run. */
export type MergeGroupJobsRequest = { repo: string; runId: number; run: RowsRun };

/** The request that reads one Actions job. */
export type ActionsJobRequest = { repo: string; jobId: string; run: RowsRun };
