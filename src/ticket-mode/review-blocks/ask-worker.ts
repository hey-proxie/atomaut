/**
 * What a finished run's round asks of its worker over the reviewer's word: that of a pull request whose review is blocked by its acceptance or its paperwork (HEY-275, HEY-375), and that of requested changes.
 * Reading an ask marks nothing: {@link recordAsks} marks it once a round that holds it is queued, so a pass that drops its lines asks again (HEY-417).
 */
import { attempt } from "../../lib/attempt.ts";
import { recordTold, setDigest } from "../paperwork/told.ts";
import type { ToldSet } from "../paperwork/told.types.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { log, messageOf } from "../pool/pool-state.ts";
import { rememberReviewers } from "../pool-reviewers/reviewer-start-attempts/memory-file.ts";
import type { Repost } from "../reviewer-port/reviewer-memory-file.types.ts";
import type { AcceptanceAsk, Asked, Mend } from "./ask-worker.types.ts";
import { acceptanceRoundLine } from "./block.ts";

/**
 * The line that asks for the block at `head` to be mended, with what it asks; none once the head was asked, or for a block that is not the acceptance's. Marks nothing.
 * @param context the pool
 * @param url the pull request's address
 * @param head the head whose review is blocked
 */
export function acceptanceAsk(context: PoolContext, url: string, head: string): AcceptanceAsk {
  const blocked = context.reviewerReposts.get(`${url}@${head}`)?.blocked;
  if (blocked?.fault !== "acceptance" || blocked.asked !== undefined) return { lines: [], mends: [] };
  return { lines: [acceptanceRoundLine(url, blocked)], mends: [{ url, head, misses: blocked.misses }] };
}

/**
 * Marks the heads of `asks` as asked, so each is asked once. A paperwork set asked here is recorded as told, so the run is not told it again while it waits (HEY-415).
 * @param context the pool
 * @param asks what the lines of the queued round ask
 * @param asks.requested the heads with requested changes
 * @param asks.mends the heads with a block to mend
 */
export function recordAsks(context: PoolContext, { requested, mends }: Asked): void {
  if (requested.length === 0 && mends.length === 0) return;
  for (const { url, head } of requested) context.reviewerResumed.add(`${url}@${head}`);
  for (const mend of mends) markMend(context, mend);
  rememberReviewers(context);
}

/**
 * Marks the block of one head as it stands now, which the sweep may have changed since the line was read. The set recorded as told is the one the line listed.
 * @param context the pool
 * @param mend the head asked, with the gaps its line listed
 * @param mend.url the pull request's address
 * @param mend.head the head whose block it is
 * @param mend.misses the gaps the line listed
 */
function markMend(context: PoolContext, { url, head, misses }: Mend): void {
  const key = `${url}@${head}`;
  const repost = context.reviewerReposts.get(key);
  if (repost !== undefined) context.reviewerReposts.set(key, askedAt(repost, context.now()));
  if (misses !== undefined) keepAsTold(context, { url, head, digest: setDigest(misses) });
}

/**
 * `repost` as asked at `at`, unless its block says it already was. A lifted block leaves the time on the record itself, so the head still asks for one round. PURE.
 * @param repost what is remembered of the head
 * @param at when the round was queued
 */
function askedAt(repost: Repost, at: number): Repost {
  const { blocked } = repost;
  if (blocked?.fault !== "acceptance") return { ...repost, asked: at };
  return { ...repost, blocked: { ...blocked, asked: blocked.asked ?? at } };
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
