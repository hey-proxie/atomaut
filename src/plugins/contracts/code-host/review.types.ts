/** Code host contract: reviewing a pull request. */

import type { ReviewedPull } from "../code-host-review-view.types.ts";
import type { EqualPatchApproval } from "../equal-patch.types.ts";

/** One status under the review claim's context on a head: its id (the host's order between two of the same second), its description, and when the host wrote it, in epoch milliseconds. */
export type ReviewClaimEntry = Readonly<{ id: number; description: string; created: number }>;

/** What reading a head's claim entries came to: the entries (none is an empty list), or why they could not be read, in the host's own words (`unreadable`), never an empty list for "could not ask". */
export type ReviewClaimRead = Readonly<{ entries: readonly ReviewClaimEntry[] }> | Readonly<{ unreadable: string }>;

/**
 * One claim to write on `head` of `repository`: a status with `description`, written as the reviewer role, whose environment (`reviewerEnvironment`, the account folder and token the reviewer acts
 * with) is `environment`.
 */
export type ReviewClaimWrite = Readonly<{ repository: string; head: string; description: string; environment: Readonly<Record<string, string>> }>;

/** The program a reviewer posts its verdict with, and the program that installs it where it runs: absolute paths of files the plugin ships. */
export type VerdictDoor = Readonly<{ source: string; installer: string }>;

/** A reply on a pull request: a conversation comment, a review in the commented state, or a comment in a review thread. `at` is epoch milliseconds, and `url` is where it can be read. */
export type Reply = Readonly<{ author: string; at: number; url: string; text: string }>;

/** Which replies to read: those posted after `since` (epoch milliseconds, exclusive) by an account in `authors`, named exactly. */
export type RepliesRequest = Readonly<{ since: number; authors: readonly string[] }>;

/** Whether a pull request's author is the org's own (`inside`) or not, which decides how much its reviewer trusts it (`review-trust.ts`). */
export type ReviewTrust = "inside" | "outside";

/**
 * What the pool reads of a pull request's reviewer: its head, whether the org's own, the reviews on it, whether its required checks have settled green, and
 * the pull request as the gate's verdict prompt reads it (`view`). `unrequiredRed` (contract 1.6) names the checks that failed and are not required: they did not hold the review, and the reviewer is told they are red. Absent when none, or when the host does not say.
 */
export type ReviewState = Readonly<{ head: string; trust: ReviewTrust; reviews: readonly Review[]; settled: boolean; unrequiredRed?: readonly string[]; view: ReviewedPull }>;

/** One review of a pull request. `body` (contract 4.9, HEY-82) is its text, by which a `needs a decision` COMMENTED review is told from any other comment; a plugin of 4.8 gives none, and the board then reads no such verdict. */
export type Review = Readonly<{ author: string; state: string; commit: string; at: number; body?: string }>;

/** The review of a pull request: what its reviewer reads, the claim it holds on a head and the door it posts its verdict through. */
export interface CodeHostReviews {
  /**
   * The pull request's state as the reviewer sees it, or null when the host does not say. REJECTS with the reviewer's refusal when its gate does not load. A host may answer from a read of the repository made a few seconds ago (the GitHub plugin's ten); `fresh: true`
   * asks for a read made now, as a caller does that is about to act on there being no review at a head (a reviewer that ended without a verdict is not asked to post it again over a review the host had not read yet).
   * @param url the pull request
   * @param options `fresh: true` asks for a read made now
   */
  readReviewState(url: string, options?: Readonly<{ fresh?: boolean }>): Promise<ReviewState | null>;
  /**
   * OPTIONAL (contract 2.0). The state {@link CodeHostReviews.readReviewState} last answered for the pull request, if that was within a minute, or null: no read is made, so it answers at once. The reviewer plugin starts a reviewer for a head the
   * sweep has just read, and its start cannot wait for a promise. A host without it is read as one that has nothing to peek at, and the reviewer then refuses the start as for a pull request that could not be read.
   * @param url the pull request
   */
  peekReviewState?(url: string): ReviewState | null;
  /**
   * The replies on the pull request at `url` that `request` names, oldest first, or null for "could not ask". A reply with no text is left out, and so is one by an account `request`
   * does not name: its text goes into a reviewer's prompt, so the host never returns a stranger's. Null is never "no replies".
   */
  readReplies(url: string, request: RepliesRequest): Promise<readonly Reply[] | null>;
  /**
   * The APPROVED verdict of the `reviewer` account at a commit other than `head` whose patch equals the head's (contract 4.3), read as the verdict door reads it: a review by that account that opens as a verdict, whose newest verdict at an equal patch it is, whose account's newest
   * non-COMMENTED review is not DISMISSED, compared by the patch id of the diff from the base. `"none"` when it read and no such approval stands; null for "could not ask" (a diff or a list that would not read, an empty diff), never "equal".
   * A host without it is read as one that cannot say, and the board then starts a reviewer for the head as before.
   * @param url the pull request
   */
  readEqualPatchApproval?(url: string, head: string, reviewer: string): Promise<EqualPatchApproval | "none" | null>;
  /** The claim entries on `head` of `repository`, read fresh (never from a cache another account's write would not have dropped), or why they could not be read (contract 1.5). */
  readReviewClaims(repository: string, head: string): Promise<ReviewClaimRead>;
  /**
   * Writes a claim as the reviewer role, and answers why the host refused (its own first line), or null once it is written (contract 1.5).
   * @param write the claim to write
   */
  writeReviewClaim(write: ReviewClaimWrite): Promise<string | null>;
  /** The verdict door a reviewer posts with (contract 1.5), or absent for a code host that ships none. */
  readonly verdictDoor?: VerdictDoor;
}
