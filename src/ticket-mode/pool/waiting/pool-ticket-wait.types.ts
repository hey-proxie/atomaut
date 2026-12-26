import type { BlockerWait } from "../../queue/queue-blocker-wait.types.ts";
import type { Entry } from "../../queue/queue-entries-and-outcomes.ts";
import type { WaitCycle } from "../../board-view/wait-cycles.types.ts";

/** A run whose worker waits on a ticket that is not done, and the cycle it is in, if any: the run is let go of to wait. */
export type BlockerRelease = Readonly<{ entry: Entry; wait: BlockerWait; cycle: ReadonlySet<string> | undefined }>;

/** A run that is queued stopped and waits on tickets the tracker does not list, with the keys it waits on. */
export type UnlistedRead = Readonly<{ entry: Entry; keys: readonly string[] }>;

/** What one pass of the ticket waits settles: the runs to let go of, the wait cycles found and the unlisted reads due. */
export type WaitSettlePlan = Readonly<{ releases: readonly BlockerRelease[]; cycles: readonly WaitCycle[]; reads: readonly UnlistedRead[] }>;

/** A stopped run to queue behind the tickets it waits on: its key, the entry it is, and the wait. */
export type BehindBlocker = Readonly<{ key: string; current: Entry; wait: BlockerWait }>;
