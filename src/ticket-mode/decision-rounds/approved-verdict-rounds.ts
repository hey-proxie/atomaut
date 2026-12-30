// @ts-check
/**
 * A queued round that answers only the reviewer's requested changes ends with no worker once the reviewer approves (HEY-363): a re-review of an edited body can approve the same head while the round waits for a slot, and then it has nothing left to do. Doubt keeps the round.
 *
 * @module
 */
import { pullLabel } from "../board-view/pull-label.ts";
import { openPulls } from "../board-view/view-types-and-filters.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { log, update } from "../pool/pool-state.ts";
import type { Entry } from "../queue/queue-entries-and-outcomes.ts";
import { doesAnswerOnlyBlocks, endApprovedRound, lastEndOf, queuedRounds } from "../queue/rounds/queue-round-pulls.ts";
import type { ApprovedPull } from "../queue/run-log.types.ts";
import type { ReviewState } from "../reviewer-port/reviewer-port.ts";
import { isReviewerAuthor, reviewVerdict } from "../reviewer-port/reviewer-port.ts";
import type { ApprovedSettlement, RoundSince } from "./approved-verdict-rounds.types.ts";
import { isAnswered, readOrSay } from "./settled-by-approval.ts";

/**
 * End every queued round of requested changes whose open pull requests are all approved now. A round with a pull request the pool's last read did not see approved costs no request. Nothing is done while a pass is filling slots.
 *
 * @param context the pool
 */
export async function settleApprovedVerdictRounds(context: PoolContext): Promise<void> {
  if (context.tickState.busy) return;
  const rounds = queuedRounds(context.store.get()).filter((round) => canBeSettled(context, round));
  for (const entry of rounds) await settleRound(context, entry);
}

/**
 * Whether the round `entry` answers only requested changes, and the last look of the pool `context` saw every open pull request of it approved.
 * @param context the pool
 * @param entry the queued round's run
 */
function canBeSettled(context: PoolContext, entry: Entry): boolean {
  const open = openPulls(entry);
  return doesAnswerOnlyBlocks(context.store.get(), entry) && open.length > 0 && open.every(({ url }) => context.pullReads.get(url)?.verdict === "approved");
}

/**
 * Ends the round `entry` of the pool `context` when a fresh read of every open pull request proves it, unless a pass began filling slots meanwhile. The run ends as of before the reads, so feedback posted during them is still new to the watch.
 * @param context the pool
 * @param entry the queued round's run
 */
async function settleRound(context: PoolContext, entry: Entry): Promise<void> {
  const { key } = entry.ticket;
  const readAt = context.now();
  const since = lastEndOf(context.store.get(), key)?.at ?? 0;
  const pulls = await Promise.all(openPulls(entry).map(({ url }) => approvedPull(context, { key, since }, url)));
  const approved = pulls.filter((pull) => pull !== null);
  if (approved.length === pulls.length && !context.tickState.busy) end(context, key, { approved, readAt });
}

/**
 * The head of `url` when the reviewer's verdict on it is an approval, nobody else's request for changes stands and it holds no feedback the run `judged` has not answered, else null.
 * @param context the pool
 * @param judged the round's ticket key and when its last end was written
 * @param url the pull request
 */
async function approvedPull(context: PoolContext, judged: RoundSince, url: string): Promise<ApprovedPull | null> {
  const state = await readOrSay(context, { key: judged.key, what: `the reviews of ${url}` }, () => context.codeHost.readReviewState(url, { fresh: true }));
  if (state === null || reviewVerdict(state.reviews, state.head) !== "convinced" || hasChangesRequestedByOthers(state)) return null;
  return await isAnswered(context, judged, url) ? { url, head: state.head } : null;
}

/** Whether a person, or anyone but the reviewer, has a request for changes standing on the pull request: among `reviews`, their newest that is not a comment, at any commit. A round may be queued for theirs, which the reviewer's approval does not answer. PURE. */
function hasChangesRequestedByOthers({ reviews }: ReviewState): boolean {
  const others = reviews.filter(({ author, state }) => !isReviewerAuthor(author) && state !== "COMMENTED").toSorted((a, b) => a.at - b.at);
  return new Map(others.map(({ author, state }) => [author, state])).values().toArray().includes("CHANGES_REQUESTED");
}

/**
 * Write the end of the round of `key` on the board `context` as `settlement` proves it, and say it in the board's log when the round was still there to end.
 * @param context the pool
 * @param key the round's ticket key
 * @param settlement the approved pull requests and when the read began
 */
function end(context: PoolContext, key: string, settlement: ApprovedSettlement): void {
  const before = context.store.get();
  const after = endApprovedRound(before, key, { ...settlement, now: context.now() });
  if (after === before) return;
  update(context, () => after);
  const named = settlement.approved.map(({ url, head }) => `${pullLabel(url)} at ${head.slice(0, 8)}`).join(" and ");
  log(`${key}: the reviewer approved ${named}, so the round queued for its requested changes ended without a worker`);
}
