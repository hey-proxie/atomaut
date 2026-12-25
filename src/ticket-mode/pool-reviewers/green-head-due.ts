/**
 * Which heads the pass of green heads looks at (A11-306), apart from that pass so `pool-reviewers.ts` stays within its length.
 *
 * @module
 */
import type { PoolContext } from "../pool/pool-context.types.ts";
import { reviewPostedAt, type ReviewState } from "../reviewer-port/reviewer-port.ts";
import { waitsOnlyForReview } from "./pool-approval-coverage.ts";

/** Whether the head of `state`, the pull request at `url` on `ctx`, is one to look at: owed a re-review that found no room, or green with no review posted, no reviewer started, no start refused and no approval carried. */
export async function isGreenHeadDue(ctx: PoolContext, url: string, state: ReviewState): Promise<boolean> {
  const key = `${url}@${state.head}`;
  const open = !reviewPostedAt(state.reviews, state.head) && !ctx.reviewerStarted.has(key) && !ctx.refusedHeads.has(key) && !ctx.reviewerMemory.carried.has(key);
  return ctx.fit.owed.has(key) || (open && (state.settled || await waitsOnlyForReview(ctx, url, state)));
}
