/** A queued order or FYI: its id, the seat it is addressed to, its text, and when it was queued. */
export type QueuedItem = { id: string; session: string; prompt: string; queuedAt?: number };
