import type { RowsRun } from "../../../../src/plugins/contracts/code-host-rows/record-shapes.types.ts";

/** The arguments of a read of a merge queue's entries for one branch. */
export type QueueEntriesArguments = { repo: string; branch: string; run: RowsRun };

/** The arguments of a count of the Actions runs of one merge group. */
export type MergeGroupRunCountArguments = { repo: string; sha: string; run: RowsRun };

/** The arguments of the removal of a pull request from the merge queue. */
export type DequeueArguments = { pullId: string; run: RowsRun };
