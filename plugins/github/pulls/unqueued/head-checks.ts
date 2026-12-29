/** Whether a pull request is approved, and since when its head has had no check run at all (contract 5.6, HEY-396). PURE. */

import type { CommitNode, VerdictReviewNode } from "../pull-node.types.ts";

/**
 * Whether `pull` is approved: GitHub's decision, or where no review is required (null), an approval at the head and nobody's latest review asking for changes.
 * @param decision the pull request's review decision, as GitHub words it
 * @param head the head commit's id
 * @param latest each reviewer's latest approval or request for changes
 */
export function isApproved(decision: unknown, head: unknown, latest: readonly VerdictReviewNode[]): boolean {
  if (decision !== null) return decision === "APPROVED";
  return latest.some((review) => review.state === "APPROVED" && review.commit?.oid === head) && latest.every((review) => review.state !== "CHANGES_REQUESTED");
}

/**
 * When the head arrived, for a head with no check run at all; null for a head that has one, and when the commit read is not the head or says nothing of its checks. GitHub gives no time of a push, so the time is the commit's, or
 * that of a later force push.
 * @param head the head commit's id
 * @param commit the newest commit of the pull request, with its `statusCheckRollup`
 * @param forcePushedAt when the newest force push was, if the host said
 */
export function uncheckedSinceOf(head: unknown, commit: CommitNode | undefined, forcePushedAt?: unknown): string | null {
  if (commit?.oid !== head || commit?.statusCheckRollup !== null || typeof commit?.committedDate !== "string") return null;
  return typeof forcePushedAt === "string" && forcePushedAt > commit.committedDate ? forcePushedAt : commit.committedDate;
}
