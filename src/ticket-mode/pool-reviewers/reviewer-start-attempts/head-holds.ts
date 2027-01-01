// @ts-check
/** What holds a head's reviewer back: a block its reviewer reported, or its paperwork. */
import { isStaleHold, paperworkHold } from "../../paperwork/gate.ts";
import type { PoolContext } from "../../pool/pool-context.types.ts";
import type { ReviewState } from "../../reviewer-port/reviewer-port.ts";
import { rememberReviewers } from "./memory-file.ts";

/** Whether the reviewer of the pull request at `url` said it can give no verdict on `head`, in the pool `context`, and nothing has ended that since (HEY-275). */
export const isReviewBlocked = (context: PoolContext, url: string, head: string): boolean => context.reviewerReposts.get(`${url}@${head}`)?.blocked !== undefined;

/** {@link isReviewBlocked} on `context` at the head of `state` of `url`, less a paperwork block the description or the release has changed since (HEY-375): that head is checked again. */
export function isStillBlockedAt(context: PoolContext, url: string, state: ReviewState): boolean {
  const blocked = context.reviewerReposts.get(`${url}@${state.head}`)?.blocked;
  return blocked !== undefined && !isStaleHold(context, blocked, state);
}

/** The list that holds the reviewer of the head of `state` of `url` back for its paperwork on `context` (HEY-375), or null. */
export const paperworkHoldOf = (context: PoolContext, url: string, state: ReviewState): Promise<string | null> => paperworkHold({ ctx: context, url, state, remember: () => rememberReviewers(context) });
