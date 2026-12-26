import type { TraceEvent } from "../../store.ts";
import type { RedeliveredCause } from "../index.types.ts";
import type { Keys } from "../pull-keys.types.ts";
import type { CHANGES } from "./repeat-pricing.ts";
import type { Part } from "./repeat-pricing.types.ts";

/** One week's repeats to count: its events and turns, the keys they name, the week's start, the turns already claimed, and the turns of each wake and row. */
export type RepeatContext = { events: TraceEvent[]; turns: TraceEvent[]; keys: Keys; at: number; claimed: Set<string>; turnsOf: { wake: Map<string, TraceEvent[]>; session: Map<string, TraceEvent[]>; row: Map<number, TraceEvent[]>; }; };

/** A wake that repeats an order its session already had, with its ledger key, the time since that key was last delivered, and what changed in between. */
export type RepeatedWake = { wake: TraceEvent; key: string; gapMs: number; change: (typeof CHANGES)[number]; };

/** A wake, and the time since its ledger key was last delivered. */
export type RepeatDelivery = { wake: TraceEvent; gapMs: number; };

/** The redelivered causes of a week, each with its row, and the three priced parts of each cause in the same order. */
export type CauseEntries = { causes: RedeliveredCause[]; parts: Record<(typeof CHANGES)[number], Part>[]; };

/** A pull request, its reviews in time order, and the reviews after its first that fall in the week. */
export type ReviewedPullRequest = { key: string; reviews: TraceEvent[]; later: TraceEvent[]; };

/** A pull request's re-queue, and the queue entry it was re-queued from. */
export type QueueReentry = { key: string; entry: TraceEvent; previous: TraceEvent; };

/** The queue exits of each pull request, the keys they name, and the turns of each row. */
export type QueueExitLookup = { exits: Map<string, TraceEvent[]>; keys: Keys; turnsOfRow: Map<number, TraceEvent[]>; };
