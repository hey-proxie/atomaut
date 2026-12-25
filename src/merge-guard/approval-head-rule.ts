#!/usr/bin/env node
// @ts-check
import type { ApprovalFacts } from "../ticket-port/approval-reads.ts";

export { latestApprovals, type ApprovalFacts } from "../ticket-port/approval-reads.ts";
import type { CommitParents } from "./approval-head-rule.types.ts";

/**
 * The refusal when no approval covers `head`, and nothing when there is no approval at all. Reviews without an opinion (COMMENTED, PENDING)
 * never count, and neither do approvals a later CHANGES_REQUESTED or DISMISSED from the same reviewer replaced. No approval raises no reason
 * because `gate` does not rerun on a review event, so refusing an unapproved head would stay red after the approval arrived.
 * @param head the PR's head commit
 * @param facts the PR's latest approvals, with the commits after each one, and the PR's own commits
 */
export function approvalHeadReasons(head: string, facts: ApprovalFacts): string[] {
  if ((facts.approvals.length === 0) || facts.approvals.some((a) => doesApprovalCover(a, head, facts.ownShas))) return [];
  const who = facts.approvals.map((a) => `${a.reviewer} at ${a.commitId.slice(0, 10)}`).join(", ");
  return [`APPROVAL DOES NOT COVER THE HEAD: approved by ${who}; the head is ${head.slice(0, 10)}.\n`
    + "  A commit after the approval is not a merge from main, so a reviewer has not read it.\n"
    + "  Merges from main do not count against an approval; any other commit does. "
    + "Ask the reviewer to re-review the new commits."];
}

/**
 * Does one approval cover `head`? True when every PR commit after the approved one is a merge from main: such a commit brings in what main
 * already carries and nothing the reviewer has not seen from this PR. A worker commit, or a merge of another branch, is new work and is not covered.
 * @param approval the approval, with the commits after it
 * @param head the PR's head commit
 * @param ownShas the PR's own commits, the shas of `main...head`
 */
export function doesApprovalCover(
  approval: ApprovalFacts["approvals"][number], head: string, ownShas: string[],
): boolean {
  if (approval.commitId === head) return true;
  if (approval.sinceApproval === null) return false;
  const own = new Set(ownShas);
  return approval.sinceApproval.filter((c) => own.has(c.sha)).every((c) => isMergeFromMain(c, own));
}

/**
 * A merge from main is read from the graph, not from a message: two or more parents, and every parent after the first is not one of the PR's own
 * commits. Such a parent is an ancestor of the head that is not the PR's own, so it is reachable from main by construction. Conservative on purpose:
 * a rebase, a force-push or a merge with main as the first parent counts as new work.
 * @param commit the PR commit being read, as the graph gives it
 * @param commit.parents the shas of its parents
 * @param own the PR's own commit shas
 */
function isMergeFromMain(commit: CommitParents, own: Set<string>): boolean {
  return commit.parents.length >= 2 && commit.parents.slice(1).every((parent) => !own.has(parent));
}
