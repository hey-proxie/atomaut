import type { StackBaseRecord } from "../board-view/view-types-and-filters.ts";
import type { PoolContext } from "../pool/pool-context.ts";
import type { Entry } from "../queue/queue-entries-and-outcomes.ts";
import type { ConflictOn } from "../queue/rounds/queue-conflict-rounds.types.ts";
import type { MergeResult } from "../stacked-pulls/stack-rebase.types.ts";

/** What a merge that found a blocker moved can say to the open pull requests of the run: a conflict round may start on them, and on which, and how many rounds it may take. */
export type RoundFeedback = { roundable: boolean; urls: string[]; conflictOn: ConflictOn; capped: number | undefined };

/** What keepStackBase reads of the stack's base. */
export type KeepStackBaseInput = { found: StackBaseRecord; clone: string; worktree: string };

/** What mergeIntoStack reads of the stack's base and its head. */
export type MergeIntoStackInput = { found: StackBaseRecord; record: StackBaseRecord; head: string | null; worktree: string };

/** What a merge of a moved stack base is made with. */
export type MergeMovedInput = { context: PoolContext; entry: Entry; found: StackBaseRecord; record: StackBaseRecord; head: string | null; worktree: string };

/** What recordMergeOutcome records of a merge. */
export type MergeOutcomeInput = { context: PoolContext; entry: Entry; found: StackBaseRecord; head: string; current: StackBaseRecord; result: MergeResult };
