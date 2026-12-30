// @ts-check
/** The reviewers' memory on disk: what the pool writes, and what it takes in of another process's starts. */
import { attempt } from "../../../lib/attempt.ts";
import { REVIEW_LEASE_MS } from "../../../ticket-port/review-claim.ts";
import type { PoolContext } from "../../pool/pool-context.types.ts";
import { log, messageOf } from "../../pool/pool-state.ts";
import type { ReviewerMemory } from "../../reviewer-port/reviewer-memory-file.types.ts";
import { readReviewerMemory, writeReviewerMemory } from "../../reviewer-port/reviewer-port.ts";

/**
 * Writes what the reviewers remember, after taking in what `ticket:review` recorded since the pool last read the file: a write of the pool's copy alone would drop it, and the pool would then start a second reviewer on that head. A file that cannot be written is said, and the reviewers carry on for this run.
 * @param context the pool
 */
export const rememberReviewers = (context: PoolContext): void => {
  const { reviewerFile, reviewerMemory, reviewerOn } = context;
  if (!reviewerOn) return;
  adoptRememberedReviewers(context);
  const written = attempt(() => writeReviewerMemory(reviewerFile, reviewerMemory));
  if (written.ok) keepFileHeads(context, reviewerMemory.heads);
  else log(`${reviewerFile} cannot be written, so a restart may start a reviewer again: ${messageOf(written.error)}`);
};

/**
 * The key under which a dropped re-review is kept in `reviewerDropped`, which keys a first start by `url@head` alone: the two are dropped apart.
 * @param key the `url@head` the re-review is kept under, as a first start keys it
 */
export const rereviewKey = (key: string): string => `${key}#rereview`;

/**
 * Takes in what the reviewer memory file says and the pool does not: a start `ticket:review` made, its `url@head` and its seat's head. The latest sighting of each instance is taken from the pool's copy or the file's, since `ticket:review` may have seen a second instance since this pool last wrote; one past the lease says nothing now, so it is neither taken in nor kept.
 * @param context the pool
 */
export function adoptRememberedReviewers(context: PoolContext): void {
  const { reviewerDropped, reviewerFile, reviewerMemory, reviewerRereviewed } = context;
  const { memory } = readReviewerMemory(reviewerFile);
  adoptStartedHeads(context, memory);
  for (const key of memory.rereviewed) if (!reviewerDropped.has(rereviewKey(key))) reviewerRereviewed.add(key);
  adoptWrittenHeads(context, memory);
  for (const [instance, at] of memory.seen) reviewerMemory.seen.set(instance, Math.max(at, reviewerMemory.seen.get(instance) ?? at));
  for (const [instance, at] of reviewerMemory.seen) if (context.now() - at >= REVIEW_LEASE_MS) reviewerMemory.seen.delete(instance);
  adoptUnclaimed(context, memory);
}

/**
 * Takes in the seats' `heads` that another process wrote to the file (HEY-341): one that differs from what the pool `context` last read or wrote there. A head the file still holds from then is old news: the pool's
 * own stands, a newer one and a seat it has since removed alike. Taking it would write the earlier head back, and the reviews of every later head would find no seat.
 */
function adoptWrittenHeads(context: PoolContext, { heads }: ReviewerMemory): void {
  for (const [label, head] of heads) if (context.reviewerFileHeads.get(label) !== head) context.reviewerMemory.heads.set(label, head);
  keepFileHeads(context, heads);
}

/** Keeps in the pool's `reviewerFileHeads` the `heads` the memory file now holds. */
function keepFileHeads({ reviewerFileHeads }: PoolContext, heads: ReadonlyMap<string, string>): void {
  reviewerFileHeads.clear();
  for (const [label, head] of heads) reviewerFileHeads.set(label, head);
}

/**
 * Takes in the heads `memory` says `ticket:review` started that the pool `context` did not: each becomes started, with its look, unless the pool dropped it
 * or had already started it (A11-235). A head the pool holds keeps its own look, which is the newer, and one it un-recorded after a refused start is not brought back.
 */
function adoptStartedHeads(context: PoolContext, memory: ReviewerMemory): void {
  for (const key of memory.started) adoptStartedHead(context, memory, key);
}

function adoptStartedHead(context: PoolContext, memory: ReviewerMemory, key: string): void {
  const { reviewerDropped, reviewerStarted, reviewerMemory } = context;
  if (reviewerDropped.has(key) || reviewerStarted.has(key)) return;
  reviewerStarted.add(key);
  const look = memory.looks.get(key);
  if (look !== undefined && !reviewerMemory.looks.has(key)) reviewerMemory.looks.set(key, look);
}

/**
 * Takes in why a start `ticket:review` made has no claim, for the heads the pool `context` still started: `memory`'s unclaimed reasons for started heads the
 * pool does not already hold a reason for.
 */
function adoptUnclaimed(context: PoolContext, memory: ReviewerMemory): void {
  const { reviewerStarted, reviewerMemory } = context;
  for (const [key, reason] of memory.unclaimed) if (reviewerStarted.has(key) && !reviewerMemory.unclaimed.has(key)) reviewerMemory.unclaimed.set(key, reason);
}
