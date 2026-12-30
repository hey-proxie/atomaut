/** The shape of an order in a queue file. */


/** One order in a queue file, as `appendOrder` writes it. */
export type QueuedEntry = { id: string; session: string; prompt: string; queuedAt: number; decision: boolean; };
