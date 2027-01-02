// @ts-check
/**
 * A refused re-review recorded once: whether it was already, the run's log, and the comment on the pull request.
 */

import { attemptAsync } from "../../../../lib/attempt.ts";
import type { Reply } from "../../../../plugins/contracts/code-host/review.types.ts";
import type { Verdict } from "../../../../review/review-verdict.types.ts";
import { isSamePull } from "../../../board-view/pull-url.ts";
import { pullsOf } from "../../../board-view/view-types-and-filters.ts";
import type { Entry } from "../../../queue/queue-entries-and-outcomes.ts";
import { recordRereview } from "../../../queue/review/queue-standoff.ts";
import { hasLogEvent } from "../../../queue/run-log.ts";
import { isSamePullMoved } from "../../../repo-moves/moves.ts";
import { isBoardsOwnComment, isRereviewComment, rereviewComment } from "../../../round-limits/standoff-words.ts";
import type { PoolContext } from "../../pool-context.types.ts";
import { log, messageOf, update } from "../../pool-state.ts";
import { blockTextOf,REPLIES_KEPT } from "../pool-deciding.ts";
import type { Pending } from "../pool-standoff.types.ts";
import type { Found, ReReview, SameHeld } from "./rereview-record.types.ts";

/**
 * The run of the queue that holds the pull request at `url`, under the name it was recorded with or the one its repository has since moved to (HEY-152), or undefined when none does (one a person opened, or a run since removed).
 * @param context the pool
 * @param url the pull request's address
 */
export const heldBy = (context: PoolContext, url: string): Entry | undefined => {
  const queue = context.store.get();
  const holding = (same: SameHeld): Entry | undefined => queue.entries.find((entry) => pullsOf(entry).some((pull) => same(pull.url)));
  return holding((held) => isSamePull(held, url)) ?? holding((held) => isSamePullMoved(queue.repoMoves, held, url));
};

/** How the board's log says a re-review the door refused ended, by its verdict. */
const ENDED_AS: Readonly<Record<Verdict, string>> = { "not-convinced": "still not convinced", convinced: "convinced, but the verdict door refused it", "needs-decision": "asking for a decision" };

/** Whether the board's own record of a re-review is among `replies` already, posted at `since` or after. */
const isRecordedOnPull = (replies: readonly Reply[], since: number): boolean => replies.some(({ text, at }) => isRereviewComment(text) && at >= since);

/**
 * The pool's memory of a re-review recorded for a pull request no run holds (it keeps no log): one key for each re-review, which began at `since`.
 * @param re a re-review of a pull request
 * @param re.url the pull request's address
 * @param re.head the commit the re-review looked at
 * @param re.since when the re-review began
 */
const memoOf = ({ url, head, since }: ReReview): string => `${url}@${head}#rereview-recorded@${since}`;

/**
 * Whether the re-review was recorded already: the run's log says so when a run holds the pull request, and the pool's memory of the sweep does when none does.
 * @param context the pool
 * @param held the run that holds the pull request, if any
 * @param re the re-review
 */
export const wasRecorded = (context: PoolContext, held: Entry | undefined, re: ReReview): boolean =>
  (held === undefined ? context.refusedHeads.has(memoOf(re)) : hasLogEvent(context.store.get(), held.ticket.key, (event) => event.kind === "rereview" && isSamePullMoved(context.store.get().repoMoves, event.url, re.url) && event.head === re.head && event.at >= re.since));

/** Whether the refused verdict of the re-review `re` is recorded already, by the pool `context`. It looks at no checkout, so it costs a sweep nothing. */
export const isRereviewRecorded = (context: PoolContext, re: ReReview): boolean => wasRecorded(context, heldBy(context, re.url), re);

/**
 * Keep the refused verdict's text and record the re-review, unless a comment on the pull request says it was recorded already.
 * @param rereview what the sweep knows of the re-review
 * @param found the refused verdict, the run that holds the pull request, and the replies
 */
export async function recordAnswered(rereview: Pending, found: Found): Promise<void> {
  rereview.seams.keepAsk(found.refused.text);
  rereview.context.refusedHeads.add(memoOf(found.began));
  if (found.held === undefined && isRecordedOnPull(found.said, rereview.look.at)) return markBlockOver(rereview);
  await recordNew(rereview, found);
}

/**
 * Log the re-review as recorded, on the run that holds the pull request and on the pull request, and mark the look.
 * @param rereview what the sweep knows of the re-review
 * @param found the refused verdict, the run that holds the pull request, and the replies
 */
async function recordNew(rereview: Pending, found: Found): Promise<void> {
  const { held, refused, said } = found;
  const replies = said.filter(({ text }) => !isBoardsOwnComment(text));
  const reply = replies.length === 0 ? null : replies.map(({ text }) => text.trim()).join("\n\n").slice(-REPLIES_KEPT);
  log(`${rereview.url}: the re-review at ${rereview.state.head.slice(0, 8)} ended ${ENDED_AS[refused.verdict]}; recorded`);
  const blockAt = rereview.block.over === undefined ? {} : { blockAt: rereview.block.over };
  if (held !== undefined) update(rereview.context, (queue) => recordRereview(queue, held.ticket.key, { result: { url: rereview.url, head: rereview.state.head, ...blockAt, review: blockTextOf(rereview.state), verdict: refused.verdict, reasons: refused.text, reply, decisions: rereview.look.decided ?? null }, now: rereview.context.now() }));
  await commentRefused(rereview.context, rereview.url, rereviewComment({ head: rereview.state.head, ...blockAt }, refused.verdict, refused.text));
  markBlockOver(rereview);
}

/**
 * Mark the head's look as refused over the block at its earlier commit, when the block is at one.
 * @param rereview what the sweep knows of the re-review
 */
export function markBlockOver(rereview: Pending): void {
  if (rereview.block.over !== undefined) rereview.seams.markRefusedOver(rereview.block.over);
}

/**
 * Posts the record of a refused re-review on its pull request, as the code host's `commentOnPull` does. A host without it is said once, and a post that fails is said: the result is in the run's log either way.
 * @param context the pool
 * @param url the pull request's address
 * @param comment the record to post
 */
async function commentRefused(context: PoolContext, url: string, comment: string): Promise<void> {
  const { codeHost } = context;
  if (codeHost.commentOnPull === undefined) return noteNoCommentOnPull(context);
  const commented = await attemptAsync(() => codeHost.commentOnPull?.(url, comment));
  if (!commented.ok) log(`${url}: the result of the refused re-review could not be commented on the pull request (${messageOf(commented.error).split("\n", 1)[0]}); it is in the run's log`);
}

/**
 * Say once in the log that the code host cannot comment on a pull request, and mark it said.
 * @param context the pool
 */
function noteNoCommentOnPull(context: PoolContext): void {
  const { refusedHeads } = context;
  if (!refusedHeads.has("no-commentOnPull")) log("the code host cannot comment on a pull request, so a refused re-review is recorded in the run's log alone");
  refusedHeads.add("no-commentOnPull");
}
