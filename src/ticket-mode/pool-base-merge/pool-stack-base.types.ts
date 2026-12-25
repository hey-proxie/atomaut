// @ts-check

import type { StackBaseRecord } from "../board-view/view-types-and-filters.ts";

/** A stack base record, with the clone and worktree it is released from. */
export type ReleaseStackInput = { record: StackBaseRecord; clone: string; worktree: string };

/** A stack base record of a run, with its worktree, to clear a hand merge from. */
export type ClearHandMergedInput = { key: string; record: StackBaseRecord; worktree: string };
