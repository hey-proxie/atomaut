/**
 * What a finished run's round asks of its worker over the reviewer's word: that of a pull request whose review is blocked by its acceptance or its paperwork (HEY-275, HEY-375), and that of requested changes.
 * Reading an ask marks nothing: {@link recordAsks} marks it once a round that holds it is queued, so a pass that drops its lines asks again (HEY-417).
 */
import { attempt } from "../../lib/attempt.ts";
import { recordTold, setDigest, type ToldSet } from "../paperwork/told.ts";
import type { PoolContext } from "../pool/pool-context.ts";
import { log, messageOf } from "../pool/pool-state.ts";
import { rememberReviewers } from "../pool-reviewers/reviewer-start-attempts.ts";
import type { ApprovedPull } from "../queue/run-log.ts";
import type { Repost } from "../reviewer-port/reviewer-port.ts";
import { acceptanceRoundLine } from "./block.ts";

/** A head whose blocked review a line asks its worker to mend, with the paperwork gaps the line lists, none for a block of the acceptance itself. */
export type Mend = Readonly<{ url: string; head: string; misses?: readonly string[] }>;

/** The heads the lines of a reviewer's word ask about: those with requested changes (`requested`), and those with a block to mend (`mends`). */
export type ReviewerAsks = { requested: ApprovedPull[]; mends: Mend[] };

/**
 * The line that asks for the block at `head` to be mended, with what it asks; none once the head was asked, or for a block that is not the acceptance's. Marks nothing.
 * @param ctx the pool
 * @param url the pull request's address
 * @param head the head whose review is blocked
 */
export function acceptanceAsk(ctx: PoolContext, url: string, head: string): Readonly<{ lines: string[]; mends: Mend[] }> {
  const blocked = ctx.reviewerReposts.get(`${url}@${head}`)?.blocked;
  if (blocked?.fault !== "acceptance" || blocked.asked !== undefined) return { lines: [], mends: [] };
  return { lines: [acceptanceRoundLine(url, blocked)], mends: [{ url, head, misses: blocked.misses }] };
}

/**
 * Marks the heads of `asks` as asked, so each is asked once. A paperwork set asked here is recorded as told, so the run is not told it again while it waits (HEY-415).
 * @param ctx the pool
 * @param asks what the lines of the queued round ask
 * @param asks.requested the heads with requested changes
 * @param asks.mends the heads with a block to mend
 */
export function recordAsks(ctx: PoolContext, { requested, mends }: Readonly<{ requested: readonly ApprovedPull[]; mends: readonly Mend[] }>): void {
  if (requested.length === 0 && mends.length === 0) return;
  for (const { url, head } of requested) ctx.reviewerResumed.add(`${url}@${head}`);
  for (const mend of mends) markMend(ctx, mend);
  rememberReviewers(ctx);
}

/**
 * Marks the block of one head as it stands now, which the sweep may have changed since the line was read. The set recorded as told is the one the line listed.
 * @param ctx the pool
 * @param mend the head asked, with the gaps its line listed
 * @param mend.url the pull request's address
 * @param mend.head the head whose block it is
 * @param mend.misses the gaps the line listed
 */
function markMend(ctx: PoolContext, { url, head, misses }: Mend): void {
  const key = `${url}@${head}`;
  const repost = ctx.reviewerReposts.get(key);
  if (repost !== undefined) ctx.reviewerReposts.set(key, askedAt(repost, ctx.now()));
  if (misses !== undefined) keepAsTold(ctx, { url, head, digest: setDigest(misses) });
}

/** `repost` as asked at `at`, unless its block says it already was. A lifted block leaves the time on the record itself, so the head still asks for one round. PURE. */
function askedAt(repost: Repost, at: number): Repost {
  const { blocked } = repost;
  if (blocked?.fault !== "acceptance") return { ...repost, asked: at };
  return { ...repost, blocked: { ...blocked, asked: blocked.asked ?? at } };
}

/**
 * Records `set` as told. A failure is logged, since it never stops the round.
 * @param ctx the pool
 * @param set the set asked
 */
function keepAsTold(ctx: PoolContext, set: ToldSet): void {
  const kept = attempt(() => recordTold(ctx.settings.stateDir, [set]));
  if (!kept.ok) log(`${set.url}: the paperwork asked of its worker could not be recorded (${messageOf(kept.error)})`);
}
