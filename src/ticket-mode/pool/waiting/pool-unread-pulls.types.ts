/** How long one address has been unread: the watches running, and the time of the first. */
export type UnreadWatch = Readonly<{ watches: number; since: number }>;

/** The unread addresses the board tracks, by ticket and then by address, and the signals last written. */
export type TrackedUnreadPulls = { runs: Map<string, Map<string, UnreadWatch>>; written: string | undefined };
