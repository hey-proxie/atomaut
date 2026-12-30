/**
 * A fresh reviewer for a head whose reviewer has ended: the pool looks again before it starts one, so a reviewer still working, or a review just posted, is not paid for twice.
 */
import type { PoolContext } from "../pool/pool-context.types.ts";
import { log } from "../pool/pool-state.ts";
import { heldBy } from "../pool/standoff/pool-standoff/rereview-record.ts";
import type { ReviewerPort,ReviewState } from "../reviewer-port/reviewer-port.ts";
import { isReviewPostedAt } from "../reviewer-port/reviewer-port.ts";
import { bodyOf, briefOf } from "./review-brief.ts";
import type { FreshLook, NoRestart, NoRestartQuery, ReviewedHead, StartAction, StartAgainRequest, StartAnswer, StartKind } from "./reviewer-start-attempts.types.ts";
import { isStillBlockedAt, paperworkHoldOf } from "./reviewer-start-attempts/head-holds.ts";
import { rememberReviewers } from "./reviewer-start-attempts/memory-file.ts";
import { startWith } from "./reviewer-start-attempts/recorded-start.ts";
import { decisionsChangeSince, rereviewBrief } from "./reviewer-start-attempts/rereview-brief.ts";
export { bodyOf, briefOf } from "./review-brief.ts";

/**
 * The first review of a head: recorded in `reviewerStarted`, under the key `reviewerDropped` has always held it by.
 * @param context the pool
 * @param url the pull request's address
 * @param state the pull request's review state, as read
 */
export const firstReviewKind = async (context: PoolContext, url: string, state: ReviewState): Promise<Omit<StartKind, "counts">> =>
  ({ recorded: context.reviewerStarted, droppedKey: (key) => key, says: "for", brief: await briefOf(context, url, state), adopts: true, body: bodyOf(state) });

/**
 * Starts a new reviewer for a head whose reviewer has ended; `counts` says whether herdr's refusal of it counts toward the head's refusal note (A11-241). It does not adopt a pane herdr still lists for the head: that is the reviewer that ended, and the port closes it before it starts the new one. The memory is written by the start.
 * It is the one path of every fresh start (A11-459, A11-485 and A11-496), and it LOOKS AGAIN FIRST (A11-519): a start closes the reviewer before it, so one that was still working, or whose review landed after the sweep read the pull request, would be cut
 * off and paid for twice. It answers `skipped` with the reason, and starts nothing, when {@link noRestartFor} finds one, or when `stillOwed`, a caller's own last look, says the head is owed none (`file`). The brief is made before that look, since it reads the tracker (HEY-207) and a review can land during a slow read.
 * `context` is the pool, `port` the reviewer, and `url` and `state` the pull request at the head. `isStillEnded` is a caller's own word that the reviewer's turn is still over, asked in place of `settled` (HEY-550). `stuck` replaces a reviewer stopped on a dialog it cannot answer (A11-496), which the port reads as working, since it has not exited.
 * `rereview` is what the reviewer before it was told had answered a review (HEY-250), which this one is told again. `answers` is what a person answered to the ask the door refused for this head (HEY-146): the fresh reviewer is then briefed as a block's re-review, with it, though its start stays a first review's. They are read before the start, which records a look that drops the ask.
 */
export async function startAgain({ ctx: context, port, url, state, counts, stillOwed, isStillEnded, stuck, answers, rereview }: StartAgainRequest): Promise<StartAnswer> {
  const isPosted = (reviews: ReviewState["reviews"]): boolean => isReviewPostedAt(reviews, state.head);
  const first = await firstReviewKind(context, url, state);
  return startOnLookingAgain({ ctx: context, reviewer: port, url, state }, { posted: isPosted, stillOwed, isStillEnded, stuck }, async () => {
    const briefed = rereview === undefined ? first.brief : { ...first.brief, rereview };
    const brief = answers === undefined ? briefed : rereviewBrief(first.brief, heldBy(context, url), { ...answers, decided: decisionsChangeSince(context.reviewerMemory.looks.get(`${url}@${state.head}`), heldBy(context, url)) });
    return startWith({ ctx: context, reviewer: port, url, state, kind: { ...first, brief, adopts: false, counts, restarts: true } });
  });
}

/** The refusal of a fresh restart, by pool and pull request, for the look that made it: its `PullRead` carries it as a first start's, so a checkout that fails on a restart is seen too (HEY-262). */
const restartRefusals = new WeakMap<PoolContext, Map<string, string>>();

export const restartRefusalsOf = (context: PoolContext): Map<string, string> => {
  const held = restartRefusals.get(context) ?? new Map<string, string>();
  restartRefusals.set(context, held);
  return held;
};

/**
 * Makes the `start` of a fresh reviewer for the head of `on`, unless {@link noRestartFor} or the caller's last look says the head is owed none now, which is answered as `skipped`.
 * The paperwork (HEY-375) is read first, so the time that takes does not fall between the look and the start.
 * @param on the reviewed head, in the pool
 * @param on.ctx the pool
 * @param on.reviewer the reviewer port
 * @param on.url the pull request's address
 * @param on.state the pull request's review state at the head
 * @param look what the fresh start looks again at
 * @param look.posted whether the verdict is among the reviews at the head
 * @param look.stillOwed the caller's last look, which says whether the head is still owed a verdict
 * @param look.isStillEnded the caller's own word that the reviewer's turn is still over, asked in place of `settled`
 * @param look.stuck whether the reviewer being replaced is stopped on a dialog
 * @param start starts the reviewer, once the look finds it owed
 */
export async function startOnLookingAgain({ ctx: context, reviewer, url, state }: ReviewedHead, { posted, stillOwed, isStillEnded, stuck }: FreshLook, start: StartAction): Promise<StartAnswer> {
  if (isStillBlockedAt(context, url, state)) return { refusal: null, tookOver: null, skipped: "review-blocked" };
  if (await paperworkHoldOf(context, url, state) !== null) return { refusal: null, tookOver: null, skipped: "paperwork" };
  const skipped = await noRestartFor(context, reviewer, { ref: { pr: url, head: state.head }, posted, isStillEnded, stuck }) ?? (await stillOwed?.() === false ? "file" : null);
  if (skipped === "posted") forgetPostedHead(context, url, state.head);
  if (skipped !== null) return { refusal: null, tookOver: null, skipped };
  const started = await start();
  if (started.refusal !== null) restartRefusalsOf(context).set(url, started.refusal);
  return started;
}

/** Forgets, in the pool `context`, the repost record of `url` at `head`, whose review was posted while a fresh reviewer was owed it, and says so: the head owes nothing (A11-519). */
function forgetPostedHead(context: PoolContext, url: string, head: string): void {
  if (context.reviewerReposts.delete(`${url}@${head}`)) rememberReviewers(context);
  log(`${url}: a review at ${head.slice(0, 8)} was posted meanwhile, so no fresh reviewer is started`);
}

/**
 * Why a fresh reviewer for `ref` (its pull request and head) is not to start now, or null when it is (A11-519): in this order, the `port`'s reviewer is working again, or the pull request read afresh through the pool `context` (never the
 * sweep's shared read, A11-365) cannot be read, has moved to another head (which gets its own first review), or has the verdict `posted` there. A caller with `isStillEnded` is asked that in place of `settled`, which calls a reviewer
 * working for minutes after its turn (HEY-550). A reviewer `stuck` on a dialog is not asked whether it works (A11-496). It changes nothing.
 */
async function noRestartFor(context: PoolContext, port: ReviewerPort, { ref, posted, isStillEnded, stuck }: NoRestartQuery): Promise<NoRestart | null> {
  const hasEnded = isStillEnded ?? (async () => await port.settled(ref) !== "working");
  if (stuck === undefined && !await hasEnded()) return "working";
  const fresh = await context.codeHost.readReviewState(ref.pr, { fresh: true });
  if (fresh === null) return "unread";
  if (fresh.head !== ref.head) return "moved";
  return posted(fresh.reviews) ? "posted" : null;
}
