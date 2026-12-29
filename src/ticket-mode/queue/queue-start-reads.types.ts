/** Why a read of the blockers of a ticket failed, and when it may be tried again. */
export type BlockersFailure = { error: string; retryAt: number };

/** A `blocks` link the board wrote to the tracker: `blocker` blocks `waiter`, made (`made`) or removed. */
export type LinkWrite = Readonly<{ blocker: string; waiter: string; made: boolean }>;

/** Why the board could not read a ticket's blockers again after a link write: the error, when it asks again, if it will, and whether the run is held until then. */
export type BlockersUnread = Readonly<{ error: string; retryAt?: number; isHeld?: boolean }>;
