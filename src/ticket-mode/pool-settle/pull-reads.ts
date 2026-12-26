// @ts-check

/** How the board reads the heads, approvals and files of a run's open pull requests from GitHub's read of them. */
import { type PullHead } from "../board-view/view-types-and-filters.ts";
import { type PullFeedback } from "../../plugins/contracts/code-host.ts";
import { reviewAtHead } from "../pr-state-machine/pr-state-machine.ts";
import type { PullRead } from "./pool-outcome.types.ts";
import type { HeadTest } from "./pull-reads.types.ts";

/**
 * Whether a head the reviewer's approval was carried to (A11-482, `reviewerMemory.carried`) reads as approved: it has no verdict of its own, and GitHub's review decision still counts the approval (approved, or none required). A decision that
 * asks for a review again (a ruleset that dismisses stale approvals) or for changes is GitHub's, and the head is not approved whatever the board recorded. PURE.
 * @param read GitHub's read of the head
 */
const doesKeepCarriedApproval = (read: PullFeedback): boolean => read.verdictAtHead === null && (read.reviewDecision === "approved" || read.reviewDecision === null);

/** Whether a head whose verdict was refused over an earlier commit's block (HEY-250) is still blocked as GitHub's `read` of it says: its decision asks for changes, and no verdict is at the head. PURE. */
const doesKeepEarlierBlock = (read: PullFeedback): boolean => read.verdictAtHead === null && read.reviewDecision === "changes-requested";

/**
 * The commit each open pull request is at, by URL, from the reads of them (A11-153): {@link pullHeadsOf} without the approval.
 * @param open the open pull requests, with what GitHub's read of each said
 */
export function headCommitsOf(open: readonly PullRead[]): Readonly<Record<string, string>> {
  return Object.fromEntries(Object.entries(pullHeadsOf(open)).map(([url, { head }]) => [url, head]));
}

/**
 * The head of each of the `open` pull requests that has one, with whether a reviewer approved it there, by URL, from the reads of them (A11-153), and what the read said of its readiness to merge at that head
 * (A11-179: its review, its red required checks and its required checks still running, each left out when the code host did not say), and the branch it conflicts with while it conflicts (A11-293). One that GitHub gave no head for is left out: nothing can be
 * compared with it. A head `isCarried` names, whose approval the board carried from an equal patch (A11-482), reads approved while GitHub's decision still counts it.
 * A head `isRefusedOver` names, whose reviewer's verdict the door refused over the block of an earlier commit (HEY-250), reads changes requested while GitHub's decision still says so and no verdict is at the head.
 * @param open the open pull requests, with what GitHub's read of each said
 * @param isCarried whether a head's approval was carried from an equal patch
 * @param isRefusedOver whether a head's verdict was refused over an earlier commit's block
 */
export function pullHeadsOf(open: readonly PullRead[], isCarried: HeadTest = () => false, isRefusedOver: HeadTest = () => false): Readonly<Record<string, PullHead>> {
  return Object.fromEntries(open.flatMap(({ url, read }) => {
    if (read.head === null) return [];
    const isCarries = isCarried(url, read.head) && doesKeepCarriedApproval(read);
    const uncarried = isRefusedOver(url, read.head) && doesKeepEarlierBlock(read) ? "changes-requested" : reviewAtHead(read);
    const review = isCarries ? "approved" : uncarried;
    const comment = read.commentReviewAtHead;
    return [[url, { head: read.head, approved: read.approvedAtHead || isCarries, ...(review === undefined ? {} : { review }), ...(comment === null || comment === undefined ? {} : { commentReview: { author: comment.author, at: comment.at } }), red: read.failing,
      ...(read.pendingRequired === undefined ? {} : { pending: read.pendingRequired }), mergeable: read.mergeable, ...(read.state === "open" && read.conflicting ? { conflict: { base: read.base } } : {}) }]];
  }));
}

/**
 * The open pull requests that read `changes-requested` at their head, by URL with that head, from the reads of them (A11-258): what a `needs-human` run ended on, for {@link pullHeadsOf}'s `review`.
 * @param open the open pull requests, with what GitHub's read of each said
 */
export function blockedPullsOf(open: readonly PullRead[]): Readonly<Record<string, string>> {
  return Object.fromEntries(Object.entries(pullHeadsOf(open)).filter(([, { review }]) => review === "changes-requested").map(([url, { head }]) => [url, head]));
}

/**
 * The files each open pull request changes, by URL, from the reads of them: a list GitHub cut short ends with an empty name, so only the files listed
 * hold (`footprintOf`). The watch and the end of a run both record it this way, so a run holds the same files either way (A11-125).
 * @param open the open pull requests, with what GitHub's read of each said
 */
export function pullFilesOf(open: readonly PullRead[]): Readonly<Record<string, readonly string[]>> {
  return Object.fromEntries(open.map(({ url, read }) => [url, read.filesComplete ? read.files : [...read.files, ""]]));
}
