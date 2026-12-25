// @ts-check
/**
 * What the merge queue last did to a pull request, and the approved ones it cannot or will not take (code host contract 5.6, HEY-396).
 */

/**
 * The last time the merge queue let go of a pull request other than by merging it: when (ISO), the host's own word for why (GitHub's, such as `failed_checks` or `manual`), who took it out (null when the queue did itself), and whether the
 * head moved since.
 */
export type LastQueueRemoval = Readonly<{ at: string; reason: string; by: string | null; headMoved: boolean }>;

/** A removal as a pull request's record carries it, with the commit of the merge group it was removed from (null when the host names none). */
export type RecordQueueRemoval = LastQueueRemoval & Readonly<{ groupCommit: string | null }>;

/** A removal as the list of approved pull requests carries it: with the names of the jobs that failed on the merge group's commit, null when they could not be read. */
export type UnqueuedRemoval = LastQueueRemoval & Readonly<{ failedJobs: readonly string[] | null }>;

/**
 * An open pull request that is approved, not in the merge queue, and either not `armed` or with no check run on its `head`. `uncheckedSince` is when that head arrived (ISO) when it has no check run at all, else null. `holds` are its `hold:`
 * labels; `removal` is null when the queue never removed it.
 */
export type UnqueuedPull = Readonly<{
  url: string; repository: string; number: number; title: string; author: string; draft: boolean; holds: readonly string[];
  head: string; armed: boolean; uncheckedSince: string | null;
  removal: UnqueuedRemoval | null;
}>;

/** One repository asked: its pull requests, or null when it could not be read, and `complete` false when only its newest open ones were read, `limit` of them at most (100 when not said). */
export type UnqueuedRepository = Readonly<{ repository: string; pulls: readonly UnqueuedPull[] | null; complete: boolean; limit?: number }>;
