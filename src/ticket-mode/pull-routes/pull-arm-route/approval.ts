// @ts-check
/** How a pull request's head is approved: by a review at it, or by the board reviewer's at an equal patch. */

import type { CodeHost } from "../../../plugins/contracts/code-host.types.ts";
import type { PullRecord } from "../../../plugins/contracts/code-host-pull-record.types.ts";
import { reviewerLogin } from "../../reviewer-port/reviewer-port.ts";
import type { Approval } from "../pull-arm-route.types.ts";
import { short } from "./answer-words.ts";
import type { ReviewVerdict,Unmet } from "./approval.types.ts";

/**
 * How the head of `record` is approved, or why it is not, asking `codeHost` only when no review approves the head: the host's review decision must be `approved`, as the arm bot requires, and an approval must sit at the head (a review
 * whose author's newest verdict it is) or be the board reviewer's at a commit with an equal patch (`readEqualPatchApproval`, A11-482).
 */
export async function approvalOf(codeHost: CodeHost, record: PullRecord): Promise<Approval | Unmet> {
  const approval: Approval | Unmet = isApprovedAtHead(record) ? { at: "head" } : await approvalAtEqualPatch(codeHost, record);
  const { reviewDecision } = record.merge;
  if (reviewDecision === "approved") return approval;
  const decided = `its review decision is ${reviewDecision ?? "none"}, not approved`;
  return { reason: "reason" in approval ? `${decided}, and ${approval.reason}` : decided };
}

/** The board reviewer's approval at a commit whose patch equals the head of `record`'s, as `codeHost` reads it, or why there is none. Never throws. */
async function approvalAtEqualPatch(codeHost: CodeHost, record: PullRecord): Promise<Approval | Unmet> {
  const equal = await equalPatchApprovalOf(codeHost, record);
  if (equal !== null && equal !== "none") return { at: "equal-patch", commit: equal.commit };
  return { reason: `no approval at its head ${short(record.head)} or at an equal patch${equal === null ? " (the equal-patch read could not answer)" : ""}` };
}

/** Whether a review of `record` approves its head: an APPROVED review at it that is still its author's newest review other than a comment. PURE. */
export function isApprovedAtHead(record: PullRecord): boolean {
  const newest = new Map<string, ReviewVerdict>();
  for (const review of record.reviews) if (review.state !== "COMMENTED") newest.set(review.author, review);
  return newest.values().some(({ state, commit }) => state === "APPROVED" && commit === record.head);
}

/** What `codeHost` reads of the board reviewer's approval at an equal patch of the head of `record`: the approval, `"none"`, or null when it cannot say (no such read, or one that could not answer or threw). Never throws. */
export async function equalPatchApprovalOf(codeHost: CodeHost, record: PullRecord): Promise<Awaited<ReturnType<NonNullable<CodeHost["readEqualPatchApproval"]>>>> {
  try {
    return (await codeHost.readEqualPatchApproval?.(record.url, record.head, reviewerLogin())) ?? null;
  } catch {
    return null;
  }
}
