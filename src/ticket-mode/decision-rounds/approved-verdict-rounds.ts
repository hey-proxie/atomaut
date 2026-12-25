// @ts-check
/**
 * A queued round that answers only the reviewer's requested changes ends with no worker once the reviewer approves (HEY-363): a re-review of an edited body can approve the same head while the round waits for a slot, and then it has nothing left to do. Doubt keeps the round.
 *
 * @module
 */
import { openPulls } from "../board-view/view-types-and-filters.ts";
import { pullLabel } from "../board-view/pull-label.ts";
import type { PoolContext } from "../pool/pool-context.ts";
import { log, update } from "../pool/pool-state.ts";
import type { Entry } from "../queue/queue-entries-and-outcomes.ts";
import { doesAnswerOnlyBlocks, endApprovedRound, lastEndOf, queuedRounds } from "../queue/queue-round-pulls.ts";
import type { ApprovedPull } from "../queue/run-log.types.ts";
import { isReviewerAuthor, reviewVerdict, type ReviewState } from "../reviewer-port/reviewer-port.ts";
import { isAnswered, readOrSay } from "./settled-by-approval.ts";

/**
 * End every queued round of requested changes whose open pull requests are all approved now. A round with a pull request the pool's last read did not see approved costs no request. Nothing is done while a pass is filling slots.
 *
 * @param ctx the pool
 */
export async function settleApprovedVerdictRounds(ctx: PoolContext): Promise<void> {
  if (ctx.tickState.busy) return;
  for (const entry of queuedRounds(ctx.store.get()).filter((round) => mayBeSettled(ctx, round))) await settleRound(ctx, entry);
}

/** Whether the round `entry` answers only requested changes, and the last look of the pool `ctx` saw every open pull request of it approved. */
function mayBeSettled(ctx: PoolContext, entry: Entry): boolean {
  const open = openPulls(entry);
  return doesAnswerOnlyBlocks(ctx.store.get(), entry) && open.length > 0 && open.every(({ url }) => ctx.pullReads.get(url)?.verdict === "approved");
}

/** Ends the round `entry` of the pool `ctx` when a fresh read of every open pull request proves it, unless a pass began filling slots meanwhile. The run ends as of before the reads, so feedback posted during them is still new to the watch. */
async function settleRound(ctx: PoolContext, entry: Entry): Promise<void> {
  const { key } = entry.ticket;
  const readAt = ctx.now();
  const since = lastEndOf(ctx.store.get(), key)?.at ?? 0;
  const pulls = await Promise.all(openPulls(entry).map(({ url }) => approvedPull(ctx, { key, since }, url)));
  const approved = pulls.filter((pull) => pull !== null);
  if (approved.length === pulls.length && !ctx.tickState.busy) end(ctx, key, { approved, readAt });
}

/** The head of `url` when the reviewer's verdict on it is an approval, nobody else's request for changes stands and it holds no feedback the run `judged` has not answered, else null. `ctx` is the pool. */
async function approvedPull(ctx: PoolContext, judged: Readonly<{ key: string; since: number }>, url: string): Promise<ApprovedPull | null> {
  const state = await readOrSay(judged.key, `the reviews of ${url}`, () => ctx.codeHost.readReviewState(url, { fresh: true }));
  if (state === null || reviewVerdict(state.reviews, state.head) !== "convinced" || othersRequestChanges(state)) return null;
  return await isAnswered(ctx, judged, url) ? { url, head: state.head } : null;
}

/** Whether a person, or anyone but the reviewer, has a request for changes standing on the pull request: among `reviews`, their newest that is not a comment, at any commit. A round may be queued for theirs, which the reviewer's approval does not answer. PURE. */
function othersRequestChanges({ reviews }: ReviewState): boolean {
  const others = reviews.filter(({ author, state }) => !isReviewerAuthor(author) && state !== "COMMENTED").sort((a, b) => a.at - b.at);
  return [...new Map(others.map(({ author, state }) => [author, state])).values()].includes("CHANGES_REQUESTED");
}

/** Write the end of the round of `key` on the board `ctx` as `settlement` proves it, and say it in the board's log when the round was still there to end. */
function end(ctx: PoolContext, key: string, settlement: Readonly<{ approved: readonly ApprovedPull[]; readAt: number }>): void {
  const before = ctx.store.get();
  const after = endApprovedRound(before, key, { ...settlement, now: ctx.now() });
  if (after === before) return;
  update(ctx, () => after);
  const named = settlement.approved.map(({ url, head }) => `${pullLabel(url)} at ${head.slice(0, 8)}`).join(" and ");
  log(`${key}: the reviewer approved ${named}, so the round queued for its requested changes ended without a worker`);
}
