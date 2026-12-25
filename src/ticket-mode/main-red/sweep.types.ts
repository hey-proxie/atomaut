import type { RunChoice } from "../queue/queue-entries-and-outcomes.ts";

/** The board's settings for one sweep test: whether it asks the writer for a fix of a check red on main. */
export type BoardOptions = { fixRedMain: boolean };

/** One call that queues tickets: their keys, the saved choice, and whether a person plans them. */
export type QueuedCall = { keys: string[]; choice: RunChoice; plan: boolean };
