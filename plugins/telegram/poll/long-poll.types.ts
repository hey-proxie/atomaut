/** What one poll answers: the updates it got and the offset that confirms them. */
export type Batch = { updates: unknown[]; cursor: number | undefined; };

/** What a long poll is asked from: the offset, and the signal that ends it. */
export type PollRequest = { cursor: number | undefined; signal?: AbortSignal };

/** An update as far as its id goes: the id, when there is one. */
export type UpdateIdCarrier = { update_id?: unknown };
