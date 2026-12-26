// @ts-check
/** A verdict the board could not post, with the reason it gave and when it may be tried again, if it may be. */
export type VerdictNotPostedGiven = Readonly<{ reason: string | undefined; retryAt?: number }>;
