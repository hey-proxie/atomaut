import type { Entry } from "../queue/queue-entries-and-outcomes.ts";

/** What a test of the board's wait sets: the fields that override the run's, and what the merged pull request says. */
export type WorldOptions = { finished?: Partial<Entry>; body?: string };
