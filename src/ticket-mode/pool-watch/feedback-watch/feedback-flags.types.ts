import type { PoolContext } from "../../pool/pool-context.ts";
import type { Entry, Queue } from "../../queue/queue-entries-and-outcomes.ts";
import type { Noted } from "../../queue/review/queue-decision-verdict.types.ts";

/** Writes the handed-back record of a run into the queue. */
export type HandedBackRecord = (queue: Queue, entry: Entry, at: number) => Queue;

/** A note the pool's looks at a run's pull requests put on it: how it is written from what was read of them, and how the queue records it. `readsFor` leaves out of those reads what the answerer holds back from the note (HEY-52), and calls `again` once it has let go. `current` is the run as it is when asked, since the reads take a while. */
export type ReadNote = Readonly<{ noteOf: (entry: Entry, reads: PoolContext["pullReads"]) => string | null; record: (queue: Queue, noted: Noted) => Queue; readsFor?: (context: PoolContext, current: () => Entry, again: () => void) => Promise<PoolContext["pullReads"]> }>;

/** How a pull request the watch read as no longer open ended. */
export type EndedPull = "merged" | "closed";

/** A run the watch flags, and the pull requests this watch read as merged or closed (HEY-118): the board's own read of a pull request is authoritative for whether it is still open, where the tracker's link can lag or be missing. */
export type FlaggedRun = Readonly<{ key: string; ended: ReadonlyMap<string, EndedPull> }>;
