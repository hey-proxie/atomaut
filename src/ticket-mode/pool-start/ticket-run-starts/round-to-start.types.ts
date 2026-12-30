import type { Entry } from "../../queue/queue-entries-and-outcomes.ts";

/** A round to start: the round itself, and the queued run it was planned from. */
export type RoundToStart = { round: Entry; queuedRun: Entry };
