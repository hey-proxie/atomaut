/**
 * What a finished run's round asks of the worker of a pull request whose review is blocked by its acceptance or its paperwork (HEY-275, HEY-375).
 */
import { attempt } from "../../lib/attempt.ts";
import { recordTold, setDigest } from "../paperwork/told.ts";
import type { PoolContext } from "../pool/pool-context.ts";
import { log, messageOf } from "../pool/pool-state.ts";
import { rememberReviewers } from "../pool-reviewers/reviewer-start-attempts.ts";
import { acceptanceRoundLine } from "./block.ts";

/**
 * One line, once for the head, recorded in the pool before it is asked; none for a block that is not the acceptance's. A paperwork set asked here is recorded as told, so the run is not told it again while it waits (HEY-415).
 * @param ctx the pool
 * @param url the pull request's address
 * @param head the head whose review is blocked
 */
export function askToMendAcceptance(ctx: PoolContext, url: string, head: string): string[] {
  const key = `${url}@${head}`;
  const repost = ctx.reviewerReposts.get(key);
  if (repost?.blocked?.fault !== "acceptance" || repost.blocked.asked !== undefined) return [];
  ctx.reviewerReposts.set(key, { ...repost, blocked: { ...repost.blocked, asked: ctx.now() } });
  rememberReviewers(ctx);
  const { misses } = repost.blocked;
  if (misses !== undefined) keepAsTold(ctx, { url, head, digest: setDigest(misses) });
  return [acceptanceRoundLine(url, repost.blocked)];
}

/**
 * Records `set` as told. A failure is logged, since it never stops the round.
 * @param ctx the pool
 * @param set the set asked
 */
function keepAsTold(ctx: PoolContext, set: Parameters<typeof recordTold>[1][number]): void {
  const kept = attempt(() => recordTold(ctx.settings.stateDir, [set]));
  if (!kept.ok) log(`${set.url}: the paperwork asked of its worker could not be recorded (${messageOf(kept.error)})`);
}
