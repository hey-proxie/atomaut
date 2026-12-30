import type { Unreadable } from "../../lib/unreadable.types.ts";
import type { Entry, RunChoice } from "./queue-entries-and-outcomes.ts";
import type { RequeueWhy } from "./run-log.types.ts";

/**
 * What the board reads of a run's background work: `live` when a shell, a Monitor or an agent runs, `over` when the run's transcript shows none running, `none` when its
 * pane counts none (a pane cannot show a background agent alone, so this may be wrong), or why neither can be read.
 */
export type Background = "live" | "none" | "over" | Unreadable;

/** Which tickets one press of Queue plans first, and on what. `batch` plans them together, {@link PLAN_BATCH_MAX} to a run. */
export type PlanFirst = Readonly<{ keys: ReadonlySet<string>; choice: RunChoice; batch?: boolean }>;

/** The order a parent's children are queued in, and what the board says about how it was found. */
export type ChildOrder = Readonly<{ keys: readonly string[]; note: string | null }>;

/** What queuing tickets takes: the choice they run on, when, and the plan-first choice, if any. */
export type EnqueueOptions = { choice: RunChoice; now: number; planFirst?: PlanFirst };

/** A change made to one entry of the queue. */
export type EntryChange = (entry: Entry) => Entry;

/** How a retry is made: when, and why it was requested. */
export type RetryOptions = { now: number; why?: RequeueWhy };
