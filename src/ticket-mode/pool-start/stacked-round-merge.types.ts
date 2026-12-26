import type { StackBaseRecord } from "../board-view/view-types-and-filters.ts";
import type { PoolContext } from "../pool/pool-context.ts";
import type { Entry } from "../queue/queue-entries-and-outcomes.ts";

/** What merging a stacked round's base into the round left: the reason the merge is held, or null when it merged, and the feedback the round is given. */
export type RoundMerge = { held: string | null; feedback: string | null };

/** The pool, the stacked run, the base it stacks on, and the clone the base is merged in. */
export type StackBaseMerge = Readonly<{ ctx: PoolContext; entry: Entry; record: StackBaseRecord; clone: string }>;
