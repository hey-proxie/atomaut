

/** Why a read of the blockers of a ticket failed, and when it may be tried again. */
export type BlockersFailure = { error: string; retryAt: number };
