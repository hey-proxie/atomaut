/** One account's pause: when the allowance returns (epoch ms), the record it was seen on, and the message. */
export type AccountLimit = { limitedUntil: number; seenOn: string; text: string; };

/** The records held, keyed by account. */
export type AccountLimits = Record<string, AccountLimit>;
