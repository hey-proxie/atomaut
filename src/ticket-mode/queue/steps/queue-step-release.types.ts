import type { ViewBlocker } from "../../board-view/view-types-and-filters.ts";
import type { Entry } from "../queue-entries-and-outcomes.ts";

/** A queued run, one of its blockers, and that blocker's run on a plan step. */
export type StepWait = Readonly<{ waiting: Entry; blocker: ViewBlocker; run: Entry; step: number }>;

/** What a test says of the waiting run: its blocker's pull requests, and any other field of the run. */
export type HeldRun = { pulls?: Record<string, string>; [field: string]: unknown };
