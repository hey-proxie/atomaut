/** Types of {@link module:round-scope}: which pull requests a round leaves alone. */

/**
 * What a round holds of its run's open pull requests (HEY-694), each by URL with a head. Those in `spares` are not the round's and are not held while they stay at that head. Those in `unapproved` were known not to be approved, spared or not:
 * nothing is expected to merge them yet, so the hold of one the round is for waits until the round has lasted a while, and is still owed if it ends with no answer before that. A spared one keeps its place there, so a later Decision that names it does not hold it at once. One pushed to by a round that so ended joins them. An entry with no such record holds every open pull request at once.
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
