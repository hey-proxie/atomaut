/** Types of code-host-pull-feedback. */

import type { CommentReview } from "./review-comments.types.ts";

/** A check failing on a pull request's head: its name and the address of the page its run reports (an Actions job's, which names the log to read), or null. */
export type FailingCheck = Readonly<{ name: string; detailsUrl: string | null }>;

/** A check in progress on a pull request's head (contract 4.17): its name, when its run started (epoch milliseconds), and the address of the page its run reports, or null. */
export type RunningCheck = Readonly<{ name: string; startedAt: number; detailsUrl: string | null }>;

/** GitHub's decision on a pull request's reviews: null is a branch that requires none. */
export type ReviewDecision = "approved" | "changes-requested" | "review-required" | null;

/**
 * One time the merge queue removed a pull request (contract 1.21): when (`at`, epoch milliseconds), the host's own `reason` (`failed_checks` for a failed `merge_group` run, and others such as a merge conflict or a manual removal), who removed it (`actor`, or null
 * when the host does not say) and the commit of the merge group it was removed from (`groupCommit`, or null), which is the `head_sha` of that group's `merge_group` run.
 */
export type QueueRemoval = Readonly<{ at: number; reason: string; actor: string | null; groupCommit: string | null }>;

/**
 * What the merge queue did to a pull request since its head last moved (contract 1.21): `queued` is whether it is in the queue now, and `removals` are the times the queue removed it after the newest commit or force-push the host read, oldest first. A pull request pushed to since has none.
 */
export type PullQueue = Readonly<{ queued: boolean; removals: readonly QueueRemoval[] }>;

/** What the board reads of one pull request. Times are epoch milliseconds, or null when there is none. */
export type PullFeedback = Readonly<{
  state: "open" | "merged" | "closed";
  /** The newest review (commented or changes requested), conversation comment or inline comment by someone other than the board's account. */
  feedbackAt: number | null;
  /** Who left feedback, each once, the author of the newest first. */
  authors: readonly string[];
  /** The checks failing on the head commit, by name: its required ones, or every one where none is required. */
  failing: readonly string[];
  /**
   * Every check failing on the head commit, counted or not, with the address of its job's page (`detailsUrl`), or null for a check that has none, such as a commit status: where its
   * log is read (A11-154). `failing` is the ones the board answers; this also lists a job behind a required roll-up that failed.
   */
  failures: readonly FailingCheck[];
  /** When the newest of those failing checks finished. */
  failedAt: number | null;
  /** Whether it conflicts with its base: GitHub says `CONFLICTING` or `DIRTY`. `UNKNOWN` (still being computed) is not a conflict. */
  conflicting: boolean;
  /** Whether the host says the branch is behind its base and may not merge until it is brought up to date (contract 1.24): GitHub's `BEHIND`. Absent when the host does not say, which is not the same as false. */
  behind?: boolean;
  /** Whether the host says the pull request may not merge as it stands (contract 1.28): GitHub's `mergeStateStatus: BLOCKED`. Absent when the host does not say, which is not the same as false. */
  blocked?: boolean;
  /**
   * The cancelled runs of the required checks on the head commit (contract 1.28), by name and the address of the run's job page, when EVERY run of a required check there that is not green is a cancelled one: a red or a still-running required run leaves it empty, since the
   * pull request then waits on something else. Several runs of one name are all listed (a concurrency group cancels one of two runs of a head, and the check is green in the other). Empty when none; absent when the host does not say, which is not the same as empty.
   */
  cancelledRequired?: readonly FailingCheck[];
  /** Whether auto-merge is on for the pull request (contract 1.25): GitHub's `autoMergeRequest` is set. Absent when the host does not say, which is not the same as false. */
  armed?: boolean;
  /** Whether GitHub says it merges cleanly: `MERGEABLE`. `UNKNOWN` (still being computed) is not mergeable, as it is not a conflict either. */
  mergeable: boolean;
  /** The commit its branch is at, or null when GitHub does not say. */
  head: string | null;
  /** Whether the newest approving or changes-requesting review on the head commit, by someone other than the board's account, approves. */
  approvedAtHead: boolean;
  /** The branch it merges into, or null when GitHub does not say. */
  base: string | null;
  /**
   * GitHub's own review decision on the pull request (contract 1.13): `approved`, `changes-requested`, `review-required`, or null when its branch requires no review. Absent when the host does not say, which is
   * not the same as null.
   */
  reviewDecision?: ReviewDecision;
  /**
   * What the newest review on the head commit that approves or requests changes says (contract 1.13), by every account but `self`, the reviewer's included (`approvedAtHead` leaves the accounts in `alsoIgnore` out):
   * `approved`, `changes-requested`, or null when no review takes a side on the head. Absent when the host does not say.
   */
  // eslint-disable-next-line clean-code/ts-no-null-and-undefined -- the GitHub plugin gives null when no review takes a side (plugins/github/pulls/pull-feedback.ts verdictAtHeadOf), and a host that does not say leaves it out (contract 1.13)
  verdictAtHead?: "approved" | "changes-requested" | null;
  /**
   * The newest conversation comment by an account one of the `reviewComments` given to {@link CodeHost.readPullFeedback} names, whose body starts with its text once trimmed, posted or last edited after the head arrived (contract 4.2), or null when there
   * is none. Absent when the host does not say: no matchers were given, or it cannot tell when the head arrived. IT IS NEVER AN APPROVAL: what it names is shown, and nothing decides on it.
   */
  // eslint-disable-next-line clean-code/ts-no-null-and-undefined -- GitHub's review comments: null when no matching comment is newer than the head (plugins/github/pulls/pull-feedback.ts:192), and left out when there are no matchers or the head's arrival is unknown (pull-feedback.ts:176-183)
  commentReviewAtHead?: CommentReview | null;
  /** The required checks on the head commit that have not concluded, by name (contract 1.13). Empty when every required check has; absent when the host does not say. */
  pendingRequired?: readonly string[];
  /**
   * The checks in progress on the head commit that hold the pull request (contract 4.17): the required ones, and the other jobs of a run that holds a required one, since a roll-up has no run of its own until the jobs before it end. Every check in progress when a required
   * check has no run on the head yet, or none is required. A queued check has not started and is not listed. Empty when none runs; absent when the host does not say.
   */
  running?: readonly RunningCheck[];
  /** The checks on the head commit that ended cancelled, required or not, each with the address of its job (contract 4.17). A check that several workflow runs hold is listed for each run in which its newest attempt was cancelled, whatever the other runs came to. Empty when none; absent when the host does not say. */
  cancelled?: readonly FailingCheck[];
  /** When the pull request's body was last edited (contract 5.2, HEY-369), or null when it never was. Absent when the host does not say, which is not the same as null. */
  // eslint-disable-next-line clean-code/ts-no-null-and-undefined -- GitHub's pull request read: null when the edit time cannot be read (plugins/github/pulls/pull-check-reading.ts:19), and left out when the reading has no lastEditedAt (plugins/github/pulls/pull-feedback.ts:340)
  bodyEditedAt?: number | null;
  /** Present and true for a pull request whose branch is in another repository, a fork (contract 5.2, HEY-369). */
  fromFork?: boolean;
  /** The pull request's body (contract 1.13), where a `Blocked-by:` line names the ticket that owns what it is waiting on. Absent when the host does not say. */
  body?: string;
  /** What the merge queue did to it since its head last moved (contract 1.21). Absent when the host does not say, which is not the same as no removals. */
  queue?: PullQueue;
  /** The files it changes, by path within its repository. */
  files: readonly string[];
  /** Whether `files` is all of them. Read a page of 100 at a time, up to {@link MAX_FILE_PAGES}: a list cut off there is not complete. */
  filesComplete: boolean;
}>;
