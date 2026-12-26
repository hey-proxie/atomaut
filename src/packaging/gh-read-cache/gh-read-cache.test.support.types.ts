/** One stored read-cache entry, and how many seconds old it is made. */
export type AgedEntry = { path: string; seconds: number };

/** The generation file written for a repository: its counter and when it was last verified. */
export type GenerationFile = { rc: string; slug: string; counter: number; verifiedSecondsAgo: number };
