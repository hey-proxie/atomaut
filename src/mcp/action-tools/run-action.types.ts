import type { Retried } from "../../ticket-mode/held-plans/held-plans.types.ts";

/** One run action: the ticket's key, the route's verb, and the words its answer starts with. */
export type RunActionSpec = Readonly<{ key: string; verb: string; done: string; timeoutMs?: number }>;

/** A Retry's answer, which says what it did with a held plan when the run had one. */
export type RetryRead = Readonly<{ retried?: Retried }>;
