import type { StackMergeFacts } from "../../plugins/contracts/code-host/merge-queue.types.ts";
import type { PoolContext } from "../pool/pool-context.ts";
import type { Entry } from "../queue/queue-entries-and-outcomes.ts";

/** What sweepStackMerges reads of the run's stack. */
export type SweepStackMergesInput = { urls: readonly string[]; skip: ReadonlySet<string>; facts: Map<string, StackMergeFacts | null> };

/** What mergeNoteOf reads of one pull request of the run. */
export type MergeNoteInput = { context: PoolContext; entry: Entry; url: string; skip: ReadonlySet<string>; read: Map<string, StackMergeFacts | null> };
