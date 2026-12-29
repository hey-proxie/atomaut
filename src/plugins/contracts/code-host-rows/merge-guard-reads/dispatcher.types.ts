/** Types of dispatcher. */

import type { At, QueuePull, RowsRun } from "../record-shapes.types.ts";

/** What the merge queue's dispatcher does: the open pull requests, the merge, the comparison with `main` and a branch's deletion. */
export interface RowsDispatcher {
  openPullsForQueue(request?: { run?: RowsRun }): QueuePull[];
  mergeQueuedPull(request: At<{ number: number }>): string;
  compareWithMain(request: At<{ repo: string; branch: string }>): { ahead_by?: number; commits?: { sha: string; commit?: { message?: string } }[] };
  deleteBranchOf(request: At<{ repo: string; branch: string }>): void;
}
