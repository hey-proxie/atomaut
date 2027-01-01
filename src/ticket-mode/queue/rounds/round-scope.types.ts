/** Types of {@link module:round-scope}: which pull requests a round leaves alone. */

/**
 * What a round holds of its run's open pull requests (HEY-694), by URL with the head each was at when the round was queued. Those in `spares` are not the round's and are not held. Those in `unapproved` are the round's, and were known not to be
 * approved: nothing can merge them yet, so their hold waits until the round has lasted a while. An entry with no such record holds every open pull request at once.
 */
export type RoundScope = Readonly<{ spares: Readonly<Record<string, string>>; unapproved: Readonly<Record<string, string>> }>;

/** A pull request as a read of it says: the head it is at, and whether it is approved there. */
export type PullNow = Readonly<{ head: string; isApproved: boolean }>;

/** A `#<number>` of a text, and what is written before it. */
export type NumberedMention = Readonly<{ before: string | undefined; number: string }>;

/** A pull request and the head it was read at. */
export type HeadOfPull = Readonly<{ url: string; head: string }>;

/** A push of the board's own: the head a branch was at, and the one it is at. */
export type HeadMove = Readonly<{ from: string; to: string }>;
