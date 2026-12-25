import type { Reading } from "./index.types.ts";

/** A reading of an item that could not be read: the board says why in brackets. */
export type UnreadableReading = Extract<Reading, { status: "unreadable"; }>;

/** A reading of a fleet job: its state, progress and estimated finish. */
export type JobReading = Extract<Reading, { job: object; }>;

/** A reading of a pull request: its state and the review on its head. */
export type PullReading = Extract<Reading, { pull: object; }>;
