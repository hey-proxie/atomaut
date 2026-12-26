import type { Entry } from "../queue/queue-entries-and-outcomes.ts";

/** What a fresh planning run is queued with: the `copies` of the plan it replaces, the `refusal` its brief quotes, and the time `at` which it is queued. */
export type FreshPlanner = Readonly<{ copies: readonly string[]; refusal: string; at: number }>;

/** Where a refused plan is copied: from ticket `key`'s plan folder `from` to its `previous-plan` folder `to`. */
export type PlanCopy = Readonly<{ key: string; from: string; to: string }>;

/** What the tracker does with the nth attach (from 1) of a ticket: throws, or takes the plan. */
export type Attempt = (attempt: number, key: string) => void;

/** The options of a planning run in a test: whether it is a batch, what the tracker does with each attach and the ticket's description. */
export type PlanningOptions = { batch?: boolean; attempt?: Attempt; description?: string };

/** A change made to one queued entry, which returns the entry as changed. */
export type EntryChange = (each: Entry) => Entry;
