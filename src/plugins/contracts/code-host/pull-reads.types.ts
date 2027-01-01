/** Code host contract: reading pull requests. */

import type { RefreshOptions } from "../allowances.types.ts";
import type { DEPENDENCY_PULL_AUTHOR } from "../code-host.ts";
import type { MergedPullsRepository, MergedPullsWindow } from "../code-host-merged-pulls.types.ts";
import type { PullFeedback } from "../code-host-pull-feedback.types.ts";
import type { PullRecord } from "../code-host-pull-record.types.ts";
import type { ReviewCommentMatcher } from "../review-comments.types.ts";

/** An open pull request the dependency bot opened (contract 1.19). `body` is OUTSIDE INPUT: the bot copies a package's release notes into it. */
export type DependencyPull = Readonly<{ url: string; number: number; title: string; headRefName: string; headSha: string; author: typeof DEPENDENCY_PULL_AUTHOR; body: string }>;

/** One commit of a closed pull request's unique work: its full SHA and the first line of its message. */
export type ClosedCommit = Readonly<{ sha: string; subject: string }>;

/**
 * What a pull request closed without merging still held (A11-249), as the host's compare of its base with its head COMMIT reads it at the moment it is read: the commits on the head that are not on the base, oldest first, and the files they change. The compare is
 * against the head's SHA and not its branch, so the read still works when someone deleted the branch. No commits means everything the pull request held is on its base. `filesComplete` is false when the host's compare stopped at its cap of files, so `files` is then a part.
 */
export type ClosedWork = Readonly<{ number: number; url: string; base: string; branch: string; head: string; commits: readonly ClosedCommit[]; files: readonly string[]; filesComplete: boolean }>;

/** One markdown section a pull request added: the file it is in, its heading line as written (`### Scripted replay`), and the lines the pull request added under it. */
export type FindingsSection = Readonly<{ file: string; heading: string; text: string }>;

/** What a merged pull request says of itself (contract 5.8): its title, number and body, where it declares what it closes or leaves. */
export type MergedDescription = Readonly<{ title: string; number: number; body: string }>;

/** What a merged pull request found (A11-167): its description and the markdown sections it added outside `.acceptance/`, `.changeset/` and `CHANGELOG.md`. `unread` (5.8) names the markdown files whose text the host would not give. */
export type MergedFindings = MergedDescription & Readonly<{ sections: readonly FindingsSection[]; unread?: readonly string[] }>;

/** A pull request that names a ticket's key (contract 1.18): where it is, its repository (`owner/name`), its state as the host says it, and its body, which is where a `Closes`, `Refs` or `Partial:` line says what it does for the ticket. */
export type NamingPull = Readonly<{ url: string; repo: string; state: "open" | "merged" | "closed"; body: string }>;

/**
 * When and how a pull request ended, as the host reads it (contract 4.12, HEY-171): `state` as the host says it, `mergedAt` and `closedAt` as ISO times (null while it has not merged, or closed), and `mergeCommit` the full SHA of the commit that
 * merged it (null when the host does not say).
 */
export type PullMerge = Readonly<{ state: "open" | "merged" | "closed"; mergedAt: string | null; mergeCommit: string | null; closedAt: string | null }>;

/**
 * What a listener on one pull request is told (contract 4.18, HEY-287): the stream is `attached`, which it may say again after a break; something `changed`, its `state` (merged, closed, reopened, ready or draft) or anything else of
 * the `pull` request (a review, a push, a conflict, a check suite); or listening has `failed` and is over, with why. A change says nothing of what the pull request is now: the code host is read for that.
 */
export type PullListener = Readonly<{ attached(): void; changed(what: "state" | "pull"): void; failed(reason: string): void }>;

/** What a code host says of pull requests: their feedback, state, work and findings, and what happens to them. */
export interface CodeHostPullReads {
  /**
   * The feedback on the pull request at `url`, leaving out what `self` wrote and what `options.alsoIgnore` wrote, or null for "could not ask".
   * @param url the pull request's address
   * @param self the account whose own feedback is left out
   * @param options what else the read is told (contract 5.0)
   * @param options.alsoIgnore further accounts whose feedback is left out: the reviewer's, which a worker does not answer and which must never move `feedbackAt`
   * @param options.reviewComments the comments that say a review was done, which `commentReviewAtHead` answers; none given leaves that field out
   */
  readPullFeedback(url: string, self: string, options?: Readonly<{ alsoIgnore?: readonly string[]; reviewComments?: readonly ReviewCommentMatcher[] }>): Promise<PullFeedback | null>;
  /**
   * The pull request's state, `OPEN`, `MERGED` or `CLOSED`, or null when the host does not say.
   * @param url the pull request
   */
  readPullState(url: string): Promise<string | null>;
  /**
   * OPTIONAL (contract 4.12, HEY-171). How the pull request at `url` ended: its state, the time it merged or closed and the commit that merged it, as a {@link PullMerge}, or null for "could not ask": an address that is no pull request of the host, a refused read and an
   * answer it cannot read are all null, never "it is open". It is a light read of the one pull request, not the full record. A host without it is read as one that can say only `readPullState`, and the board then records a merge with no commit and no time.
   */
  readPullMerge?(url: string): Promise<PullMerge | null>;
  /**
   * The URLs of a repository's open pull requests, or null for "could not ask" (a list at its limit is also null).
   * @param repository the repository, as `owner/name`
   */
  openPullUrlsOf(repository: string): Promise<string[] | null>;
  /**
   * The open pull requests of `repository` (`owner/name`) that the dependency bot ({@link DEPENDENCY_PULL_AUTHOR}) opened, or null for "could not ask": a repository the host cannot read, an answer it cannot read and a list cut short at the host's limit are
   * all null. Null is never "there are none". The host filters by AUTHOR, never by title (and without a search-backed flag such as `gh pr list --author`, whose allowance is small): this is the trust boundary of the board's dependency tickets. A host without it is read as one that cannot be asked (contract 1.19).
   */
  openDependencyPulls?(repository: string): Promise<readonly DependencyPull[] | null>;
  /**
   * Every pull request of `repositories` (`owner/name`) whose title or body names `key`, in any state, or null for "could not ask": a repository the host cannot read, an answer it cannot read, and a list cut short at the host's limit are all null.
   * Null is never "none names it". The host answers what it finds and judges nothing: a pull request that only mentions the key in passing is listed too, and the caller decides which of them are the ticket's. A host without it is read as one that
   * cannot be asked (contract 1.18).
   */
  pullsNaming?(key: string, repositories: readonly string[]): Promise<readonly NamingPull[] | null>;
  /**
   * What the merged pull request at `url` found (contract 1.4), or null for "could not ask": a pull request that has not merged is null too, since its findings are not final. Null is never "it
   * found nothing". A host without it passes no findings on.
   */
  readMergedFindings?(url: string): Promise<MergedFindings | null>;
  /** The title, number and body of the merged pull request at `url` (contract 5.8), or null as `readMergedFindings` answers it. It needs no diff. A host without it is asked `readMergedFindings`. */
  readMergedDescription?(url: string): Promise<MergedDescription | null>;
  /**
   * What the pull request at `url` still held when it closed (contract 1.20), or null for "could not ask": a pull request that is open or merged, an address that is no pull request of the host, a refused read, an answer it cannot read and a compare cut short
   * of its commits are all null. Null is never "it held nothing": a pull request whose commits are all on its base answers a {@link ClosedWork} with no commits. A host without it is read as one that cannot be asked.
   */
  readClosedWork?(url: string): Promise<ClosedWork | null>;
  /**
   * What the OPEN pull request at `url` holds that its base does not (contract 4.4), read as {@link CodeHostPullReads.readClosedWork} reads a closed one: the commits on its head that are not on its base and the files they change, as the host's compare of the base with the head COMMIT reads them. Null for "could not ask":
   * a pull request that is not open, an address that is no pull request of the host, a refused read, an answer it cannot read and a compare cut short of its commits are all null. A pull request whose commits are all on its base answers a {@link ClosedWork} with no commits. A host without it is read as one that cannot be asked.
   */
  readOpenWork?(url: string): Promise<ClosedWork | null>;
  /**
   * The pull request at `url` read in full (contract 4.4): its body, reviews, inline comments, checks, merge state, changed files and the open pull requests of its repository that change the same files, or null for "could not ask": an address that is no pull request of the host,
   * a refused read and an answer it cannot read are all null. Null is never "it has none of these". A host without it is read as one that cannot be asked.
   */
  readPullRecord?(url: string): Promise<PullRecord | null>;
  /**
   * Contract 5.9 (HEY-440): the pull requests of each of `repositories` merged within `window`, each with when it was opened, first reviewed, last approved and merged, and each removal from the merge queue. A repository that cannot be read, or not
   * whole, says so with `pulls: null`, never an empty list.
   */
  readMergedPulls?(repositories: readonly string[], window: MergedPullsWindow): Promise<readonly MergedPullsRepository[]>;
  /**
   * Drops what the host holds of the pull request at `url`, so the next read of it is a fresh one (contract 2.1). `options` says how. A host shares its readings, so a read can be minutes old, and may remember one that merged for longer; a caller that writes what it read
   * down to compare it with the pull request later (a head, a description) calls this first. A host that holds nothing back has nothing to drop, and is read as one that has it. Since contract 5.20 (HEY-692), `fromEvent` says an event named the pull
   * request, which tells the host that events arrive, and a host that is short of its allowance may then leave it to its next list.
   */
  refreshPull?(url: string, options?: RefreshOptions): void;
  /**
   * Listens to what happens to the pull request at `url` (contract 4.18, optional, HEY-287), telling `listener`, and returns what stops it. Events that happened before `attached`, or while the stream was detached, are not replayed.
   * It tells nothing before it has returned.
   * It tells nothing once stopped, or once it has `failed`.
   */
  listenToPull?(url: string, listener: PullListener): () => void;
}
