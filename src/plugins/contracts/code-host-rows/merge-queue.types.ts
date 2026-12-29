/** Types of merge-queue. */

import type { At, DisarmSeat, QueueEntry, RowsRun } from "./record-shapes.types.ts";

/** Arming, readying and the merge queue: the seat that disarms, the entries and their removal. */
export interface RowsMergeQueue {
  readDisarmSeat(request: At<{ number: string; repo: string }>): DisarmSeat;
  disableAutoMergeOf(request: At<{ number: string; repo: string }>): void;

  outsideArmListArgs(repository: string, limit: number): string[];
  readyPullRequest(request: At<{ number: number; repo: string; undo?: boolean }>): void;

  queueEntriesOf(request: { repo: string; branch: string; run: RowsRun }): QueueEntry[];
  mergeGroupRunCountOf(request: { repo: string; sha: string; run: RowsRun }): number;
  dequeuePullRequestOf(request: At<{ pullId: string }>): void;
}
