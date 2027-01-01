import type { Entry } from "../queue/queue-entries-and-outcomes.ts";

/** The kind a start is ranked by within its level: a planned first step, a Decisions round, an interrupted run, the other begun work, or a first start. */
export type StartKind = "decisions" | "interrupted" | "talk" | "round" | "step" | "planned" | "first";

/** What an order is worked out from: the clock, when there is one, and which queued runs can start, since a batch counts at the level of its best member that can. */
export type OrderReading = Readonly<{ now?: number; ready: ReadonlySet<Entry> }>;

/** A function that says the key of an item. */
export type KeyOf<Item, Key> = (item: Item) => Key;
