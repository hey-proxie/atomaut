/**
 * The merged pull requests of several repositories in a stretch of time (code host contract 5.9, HEY-440): when each was opened, first reviewed, last approved and merged, each time the merge queue let go of it, and (5.18, HEY-636) what its description says it follows.
 */

/** One time the merge queue let go of a pull request other than by merging it: when (ISO), the host's own word for why, who took it out (null when the queue did itself) and the merge group's commit (null when the host names none). */
export type MergedPullRemoval = Readonly<{ at: string; reason: string; by: string | null; groupCommit: string | null }>;

/** What a description says its pull request follows: the addresses of those it reverts, and of each that it says caused it the address, or the key of a ticket. */
export type MergedPullFollows = Readonly<{ reverts: readonly string[]; causedBy: readonly string[] }>;

/** One merged pull request. `follows` is left out by a host that does not read descriptions, which is not the same as two empty lists. `firstReviewAt` is its first submitted review by someone other than its author, and `approvedAt` the last approval before the merge; null when it had none. Times are ISO. */
export type MergedPull = Readonly<{
  url: string; repository: string; number: number; openedAt: string; mergedAt: string; firstReviewAt: string | null; approvedAt: string | null; removals: readonly MergedPullRemoval[]; follows?: MergedPullFollows;
}>;

/** One repository asked: its pull requests merged in the stretch, or null when it could not be read, or not read whole. Never an empty list for that. */
export type MergedPullsRepository = Readonly<{ repository: string; pulls: readonly MergedPull[] | null }>;

/** The stretch asked about, as ISO times: `since` included, `until` not. */
export type MergedPullsWindow = Readonly<{ since: string; until: string }>;
