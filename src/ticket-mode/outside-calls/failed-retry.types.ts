import type { Queue } from "../queue/queue-entries-and-outcomes.ts";

/** What asks a failed request again: who asks, the new request's id `as`, and the time (ms). */
export type AskAgain = Readonly<{ agent: string; as: string; now: number }>;

/** A request, named by its id. */
export type RequestRef = Readonly<{ id: string }>;

/** A request whose failure is recorded: the failure's words. */
export type FailedRun = Readonly<{ failure: string }>;

/** A queue, with the words of the cap that refused its change when it did. */
export type QueueWithRefusal = Readonly<{ queue: Queue; refused?: string }>;

/** A function that throws what a test makes it throw: its failure, as a call. */
export type FailureThrower = () => unknown;

/** A run the test makes while it writes to stderr: it is awaited. */
export type StderrRun = () => Promise<unknown>;
