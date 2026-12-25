/** One hold: the pull request and the head held, each miss as it is worded, since when (ms), and the digest of the body they were read from. */
export type PaperworkHold = Readonly<{ url: string; head: string; misses: readonly string[]; since: number; body?: string }>;
