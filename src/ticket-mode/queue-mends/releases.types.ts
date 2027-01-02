/** A release of the hold after removals: the head it was made at, and when (epoch milliseconds). */
export type Release = Readonly<{ head: string; at: number }>;

/** What of a hold record says which release is of it. */
export type HeldAt = Readonly<{ head: string; removedAt?: number }>;

/** The releases, by the pull request's address. */
export type Releases = Readonly<Record<string, Release>>;
