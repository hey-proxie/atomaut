/** The facts of a queued order that say whether it is held as an FYI: its session, its declarations, and whether it re-sends a killed order. */
export type FyiFacts = { session: string; decision?: boolean; fyi?: boolean; resume?: boolean; };

/** An order in the queue, as a fold over it reads it: its id, session, text, when it was queued, and whether it has a decision or is an FYI. */
export type FoldedHandoff = { id: string; session: string; queuedAt?: number; decision?: boolean; fyi?: boolean; resume?: boolean; };

/** Tells whether a label is a lead seat. */
export type LeadTest = (label: string) => boolean;

/** The options of {@link foldFyis}: the clock, and the lead-seat test. */
export type FoldFyisOptions = { now?: number; isLead?: LeadTest; };

/** An order that can be batched: its id, session, authored text, when it was queued, and whether it asks for an answer. */
export type BatchableHandoff = { id: string; session: string; prompt: string; queuedAt?: number; decision?: boolean; };

/** The options of {@link handoffBatches}: the clock, the byte budget of one delivery, and the labels of the engineer pool. */
export type HandoffBatchOptions = { now?: number; budget?: number; roster?: readonly string[]; };

/** One delivery built from a session's orders: the session, its cause key, its text and the ids it retires. */
export type HandoffBatch = { session: string; causeKey: string; prompt: string; ids: string[]; };

/** The byte budget and roster one session's batch is filled with. */
export type BatchBudget = { now: number; budget: number; roster: readonly string[]; };

/** An order taken into a batched delivery: its session, text, when it was queued, and its declarations. */
export type BatchedEntry = { session: string; prompt: string; queuedAt?: number; decision?: boolean; resume?: boolean; };

/** What a batched prompt is built from: the orders it carries, the ones that did not fit, the time, and the rendered body. */
export type BatchedPromptArguments = { take: readonly BatchedEntry[]; held: readonly unknown[]; now: number; body: string; };

/** Orders that declare whether they ask for an answer, which the decision header reads. */
export type DecisionDeclared = { decision?: boolean; };

/** A queued order given to {@link handoffOrder}: its id, session, text, when it was queued, and whether it re-sends a killed order. */
export type HandoffOrderInput = { id: string; session: string; prompt: string; queuedAt?: number; resume?: boolean; };

/** The options of {@link fitBatch}: the batch's clock, and the width of the name its `<you>` carries. */
export type FitBatchOptions = { now?: number; labelBytes?: number; };

/** The orders that fit in one delivery, and the ones held back. */
export type FittedBatch<T> = { take: T[]; held: T[]; };

/** The inputs of {@link fittingCount}: the queue, the budget, the time and the width of `<you>`'s name. */
export type FittingArguments<T> = { queue: readonly T[]; budget: number; now: number; labelBytes: number; };

/** An order's charge: the order, how many orders the batch holds, the time, and the width of `<you>`'s name. */
export type OrderCharge = { order: DeclaredOrder; queued: number; now: number; labelBytes: number; };

/** The order a charge or a heading is made for: its authored text, when it was queued, and whether it asks for an answer. */
export type DeclaredOrder = { prompt: string; queuedAt?: number; decision?: boolean; };

/** One order's heading inside a batch: the order, its place in the batch, how many orders the batch holds, and the time. */
export type OrderHeading = { order: DeclaredOrder; index: number; total: number; now: number; };

/** The queued time of an order, when it has one. */
export type QueuedAt = { queuedAt?: number; };

/** An order with its authored text and when it was queued, which fitting needs. */
export type FittableOrder = { prompt: string; queuedAt?: number; };

/** The orders of a fold split into what is delivered, what is held as FYIs, and what has expired. */
export type FoldedFyis<T> = { deliver: T[]; held: T[]; expired: T[]; };

/** An order that names the session it is for. */
export type SessionKeyed = { session: string; };
