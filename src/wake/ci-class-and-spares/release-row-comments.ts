/**
 * The comments a release leaves on its row: what happened, what was kept, and what happens next, each sentence chosen by the reason of the release.
 */
import type { ReleaseRequest } from "../../claims/claim-stall.ts";
import { ANSWER_PREFIX } from "../../holds/waiting-condition.ts";
import { READY_LABEL } from "../../project/project-vocabulary.ts";
import { workAtRisk } from "../../claim-stall/stall-causes-and-claim-readings.ts";
import { mergedPrMention, openPrMentions } from "../../claims/claim-stall.ts";

/**
 * The comment a release leaves ON THE ROW: what happened, what was kept and where, and what happens next. The row is the state, and the
 * machine-readable half (labels, the claim record) is written by `decline`; this is the half a person reads.
 * @param request the release request
 * @param plan whether the worktree is kept, its work, whether its branch is on origin, and whether `ready` was restored
 * @param plan.keep whether the worktree is kept
 * @param plan.work the holder's work at risk, read fresh
 * @param plan.onOrigin whether the branch is on origin
 * @param plan.restored whether `decline` put `ready` back
 */
export function releaseComment(request: ReleaseRequest, plan: { keep: boolean; work: ReturnType<typeof workAtRisk>; onOrigin: boolean; restored?: boolean; }): string {
  const kept = plan.keep
    ? `The worktree \`${request.worktree}\` on \`${request.branch}\` was KEPT with everything in it (${plan.work.dirty} changed file(s), `
      + `${plan.work.unpushed} commit(s) not on any remote): the next instance for this row starts in it and continues, and nothing was removed.`
    : "Nothing was left on this host worth keeping, so no worktree was kept.";
  return `**Claim released by the gate (#2470).** \`${request.session}\` held this row, and ${releaseHeadline(request)}. ${kept} ${nextOfRelease(request, plan)}`;
}

function nextOfRelease(request: ReleaseRequest, plan: { onOrigin: boolean; restored?: boolean; }): string {
  if (request.why === "closed") return "The row is CLOSED, so it is NOT back in the pool and nothing was restored; a per-row instance holding no open row is ended by the gate once it is between turns.";
  if (request.why === "merged") return `\`${ANSWER_PREFIX}${request.answer}\` is set: whether the row is finished, or needs re-scoping, is theirs to rule. If more work is needed a fresh \`worker-<row>\` is started.`;
  if (plan.restored === false) return notInThePool(request);
  if (plan.onOrigin) {
    return "The row is back in the pool, BUT its branch is on `origin` with no pull request, so #2031's `row-branch-unshipped` holds it for `product-manager` "
      + "to read first (open the PR, delete the branch, or rename it); the kept worktree waits, and the respawn adopts it once the row is offered.";
  }
  if (request.why === "wait") return "The row is back in the pool with its wait field still on it: the gate offers it again once the wait clears, so no engineer slot is held meanwhile.";
  return "The row is back in the pool, and a fresh instance takes it.";
}

/**
 * Why a released row did NOT go back to the pool. A row released with an open pull request was `ready` before the
 * claim and is held on purpose, so it must not be told it was never `ready`: `answer:product-manager` is set, and the PR and the kept worktree stay.
 * @param request the release request
 */
function notInThePool(request: ReleaseRequest): string {
  if ((request.openPrs ?? []).length === 0) {
    return `The row was NOT \`${READY_LABEL}\` before it was claimed, so it is NOT back in the pool: \`product-manager\` promotes it again when it should be taken.`;
  }
  return `${openPrMentions(request)} is OPEN and carries the work, so the row is NOT back in the pool (a fresh instance would build it beside that pull request): `
    + `\`${ANSWER_PREFIX}${request.answer}\` is set, and \`${request.answer}\` reads the pull request and rules -- adopt it (a fresh \`worker-<row>\` is `
    + "started on the existing branch) or close it and re-promote the row.";
}

/**
 * @param request the release request
 * @returns the sentence the release comment opens with
 */
function releaseHeadline(request: ReleaseRequest): string {
  return headlineOfRowState(request) ?? headlineOfQuietHolder(request);
}

function headlineOfRowState(request: ReleaseRequest): string | null {
  if (request.why === "merged") return `${mergedPrMention(request)} MERGED and this row stayed open, so the work landed and the holder has nothing left on it`;
  if (request.why === "blocked") return `this row carries an open \`blockedBy\` edge on ${(request.edges ?? []).map((n) => `#${n}`).join(", ")} and the holder holds nothing built`;
  if (request.why === "wait") return `this row's only remaining step is a wait the holder cannot finish through (${request.waiting ?? "a declared wait"}, #4637) and the holder holds nothing built`;
  if (request.why === "closed") return `this row was CLOSED while it still carried the claim${request.interrupt === true ? `, and \`${request.session}\` was mid-turn on it, so its turn was interrupted (#3535)` : " (#3535)"}`;
  if (request.why === "gone") return `\`${request.session}\` no longer exists in herdr's own workspace listing (#2747), not merely quiet`;
  return null;
}

function headlineOfQuietHolder(request: ReleaseRequest): string {
  if (request.why === "stalled" && request.nudges !== undefined) {
    return `${request.nudges} ${request.nudges === 1 ? "nudge" : "nudges"} went unanswered (the branch gained no commit and no head moved after any of them), and the pull request is left open as it is`;
  }
  return `nothing on this row moved for ${request.idleMinutes} minutes (no commit, push, pull request, changed file or row comment) and the nudge was not answered`;
}
