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
