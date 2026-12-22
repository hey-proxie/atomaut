/**
 * Split out of `src/plugins/fakes/code-host-rows.ts` so both files stay within 500 lines (max-lines burndown).
 * Moved: FakeRowPull. The reasoning each declaration carries moved with it.
 */
// @ts-check

import type { ClosingIssue, GuardCheckRun, QueuePull } from "../contracts/code-host-rows.ts";

/**
 * A pull request as row mode reads it: its number, body, branch, labels, draft state, whether auto-merge is requested, and whether it has merged. The fields after `comments` are what arming and the merge
 * guard read (A11-160, step 5), and each is optional with the default a plain open pull request against `main` has: no author, an unknown head, nothing running, not in a fork, no decision.
 */
export type FakeRowPull = {
  number: number; body: string; headRefName: string; labels: string[]; isDraft: boolean; armed: boolean; merged: boolean; mergedAt: string | null; createdAt: string; comments: string[];
  title?: string; author?: string | null; baseRefName?: string; headRefOid?: string; mergeStateStatus?: string; mergeable?: string; isCrossRepository?: boolean; reviewDecision?: string | null;
  /** Set when the pull request was closed without merging. */
  closedAt?: string | null;
  /** When it was last updated (a comment after a merge moves it); absent is when it merged, was closed, or was created. */
  updatedAt?: string;
  /** The check runs of the head commit, as the merge guard reads them; the sweep counts them. */
  checkRuns?: GuardCheckRun[];
  /** The checks as the merge queue's dispatcher reads them off the pull request. */
  rollup?: QueuePull["statusCheckRollup"];
  /** When the merge queue ejected it for failed checks with its head unmoved since, or null. */
  ejectedAt?: string | null;
  /** Set when the queue's history of the pull request cannot be read: the code host answers `null`, which is never 'not ejected'. */
  ejectionUnread?: boolean;
  /** The rows GitHub resolves it as closing. */
  closes?: ClosingIssue[];
  /** How many commits of `main` its head does not contain. */
  behindBy?: number | null;
  /** The reason arming it is refused (the error `gh` prints), and whether an arm that is not refused takes (default: it does). */
  armRefusal?: string | null;
  armTakes?: boolean;
  /** The files it changes past the listing's first hundred, and the shas of its commits, oldest first (the gate pages the first and compares the second). */
  files?: string[];
  commits?: string[];
  /** The sha it merged at, as a window read of merged pull requests selects it (`mergeCommit{oid}`). */
  mergeCommit?: string;
  /** The reviews it has (`state`, and when it was `submittedAt`) and when it entered the merge queue: what the approved-unqueued reading measures (`code-host-approved-unqueued.ts`). */
  reviews?: { state: string; submittedAt: string }[];
  queuedAt?: string[];
};
