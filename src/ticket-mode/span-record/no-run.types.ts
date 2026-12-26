import type { Queue } from "../queue/queue-entries-and-outcomes.ts";

/** What the no-run note is read from: the queue as the pass left it. */
export type NoRunInput = Readonly<{ queue: Queue }>;

/** A ticket with no run on the board that a person decides for, with the tickets it holds back. */
export type PersonDecision = { key: string; form: string; waiters: string[] };
