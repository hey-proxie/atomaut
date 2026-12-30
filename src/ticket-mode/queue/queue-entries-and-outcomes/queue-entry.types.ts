/** One ticket's entry on the queue: the fields a run keeps from its queueing to its outcome, and the phase and model choice it runs on. Types only. */
import type { EntryPaths } from "./queue-entry/paths.types.ts";
import type { EntryPlan } from "./queue-entry/plan.types.ts";
import type { EntryPulls } from "./queue-entry/pulls.types.ts";
import type { EntryRecovery } from "./queue-entry/recovery.types.ts";
import type { EntryReview } from "./queue-entry/review.types.ts";
import type { EntryRun } from "./queue-entry/run.types.ts";
import type { EntrySession } from "./queue-entry/session.types.ts";
import type { EntryWaits } from "./queue-entry/waits.types.ts";

/** A queue entry: the fields of every part of it. */
export type Entry = EntryPlan & EntryRun & EntryPulls & EntryPaths & EntryReview & EntrySession & EntryWaits & EntryRecovery;
