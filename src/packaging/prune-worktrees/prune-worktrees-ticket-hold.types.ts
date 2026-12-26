import type { Entry } from "../../ticket-mode/queue/queue-entries-and-outcomes.ts";

/** A tree merged and clean, and one whose committed work is not on main, which only the #4620 by-ref rule removes. */
export type Shape = "merged" | "ahead";

/** A ticket's entry in the queue file: its key, its phase, and the state the tracker gives it. */
export type QueueEntry = { key: string, phase: Entry["phase"], trackerState?: string };

/** The options of one prune in these tests: whether it only lists. */
export type PruneOptions = { dryRun: boolean };
