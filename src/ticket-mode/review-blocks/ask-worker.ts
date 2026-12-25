/**
 * What a finished run's round asks of the worker of a pull request whose review is blocked by its acceptance or its paperwork (HEY-275, HEY-375).
 */
import { attempt } from "../../lib/attempt.ts";
import { recordTold, setDigest } from "../paperwork/told.ts";
import type { ToldSet } from "../paperwork/told.types.ts";
import type { PoolContext } from "../pool/pool-context.ts";
import { log, messageOf } from "../pool/pool-state.ts";
import { rememberReviewers } from "../pool-reviewers/reviewer-start-attempts.ts";
import { acceptanceRoundLine } from "./block.ts";

/**
 * One line, once for the head, recorded in the pool before it is asked; none for a block that is not the acceptance's. A paperwork set asked here is recorded as told, so the run is not told it again while it waits (HEY-415).
 * @param context the pool
 * @param url the pull request's address
 * @param head the head whose review is blocked
 */
export function askToMendAcceptance(context: PoolContext, url: string, head: string): string[] {
  const key = `${url}@${head}`;
  const repost = context.reviewerReposts.get(key);
  if (repost?.blocked?.fault !== "acceptance" || repost.blocked.asked !== undefined) return [];
  context.reviewerReposts.set(key, { ...repost, blocked: { ...repost.blocked, asked: context.now() } });
  rememberReviewers(context);
  const { misses } = repost.blocked;
  if (misses !== undefined) keepAsTold(context, { url, head, digest: setDigest(misses) });
  return [acceptanceRoundLine(url, repost.blocked)];
}

/**
 * Records `set` as told. A failure is logged, since it never stops the round.
 * @param context the pool
 * @param set the set asked
 */
function keepAsTold(context: PoolContext, set: ToldSet): void {
  const kept = attempt(() => recordTold(context.settings.stateDir, [set]));
  if (!kept.ok) log(`${set.url}: the paperwork asked of its worker could not be recorded (${messageOf(kept.error)})`);
}
