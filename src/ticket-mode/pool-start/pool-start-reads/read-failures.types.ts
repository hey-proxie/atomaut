import type { Entry } from "../../queue/queue-entries-and-outcomes.ts";

/** A failed read of the blockers or plans of runs: the runs it was for, what went wrong, and when to ask again. */
export type ReadFailure = Readonly<{ before: readonly Entry[]; keys: readonly string[]; reason: string; retryAt: number }>;

/** A failed read of the keys' blockers, with the first line of its error and when to ask again. */
export type KeysReadFailure = Readonly<{ keys: readonly string[]; error: string; retryAt: number }>;
