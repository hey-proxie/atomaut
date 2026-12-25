/**
 * A queued Decisions round that a review has already settled ends with no worker (HEY-325). When a reviewer that was briefed with the ticket's present Decisions approves the head, the round has nothing left to do, and while it waits for a slot the
 * board holds the approved pull request out of the merge queue. The proof is what the reviewer was briefed with, not when it posted: one started before the decision can post after it. Doubt keeps the round.
 *
 * @module
 */
import { attemptAsync } from "../../lib/attempt.ts";
import { pullLabel } from "../board-view/pull-label.ts";
import { openPulls } from "../board-view/view-types-and-filters.ts";
import type { PoolContext } from "../pool/pool-context.ts";
import { currentText } from "../pool-reviewers/pool-held-text.ts";
import { feedbackSince } from "../pool-settle/pool-outcome.ts";
import { log, messageOf, update } from "../pool/pool-state.ts";
import type { Entry } from "../queue/queue-entries-and-outcomes.ts";
import { endSettledRound, lastEndOf, queuedRounds, type Settlement, waitsOnlyForDecision } from "../queue/queue-round-pulls.ts";
import type { ApprovedPull } from "../queue/run-log.ts";
import { readFeedbackOf } from "../pull-reading/read-feedback.ts";
import { newestReviewOn, reviewVerdict, startOfLook } from "../reviewer-port/reviewer-port.ts";
import { boardRecordsOf, withoutBoardRecords } from "../decisions/board-records.ts";
import { decisionsOf } from "../decisions/ticket-decisions.ts";
import { type TicketRead, ticketReadOf } from "../ticket-source/ticket-read.ts";

/** What each open pull request of a round is judged by: the run's ticket, the Decisions its reviewer is to have been briefed with, and when the run last ended. */
type Judged = Readonly<{ key: string; decisions: string; records: readonly string[]; since: number }>;

/** Whether a reviewer briefed with `briefed` was given `decisions`, the recorded entries `records` aside; false when what it was given is not known. */
const isBriefedWith = (briefed: string | undefined, decisions: string, records: readonly string[] | undefined): boolean => briefed !== undefined && withoutBoardRecords(briefed, records) === decisions;

/**
 * End every queued Decisions round whose open pull requests a reviewer has approved since reading the newest decision. A round with no such approval on the pool's last read costs no request. Nothing is done while a pass is filling slots, which
 * chose its starts from the queue as it was.
 *
 * @param ctx the pool
 */
export async function settleApprovedDecisionRounds(ctx: PoolContext): Promise<void> {
  if (ctx.tickState.busy) return;
  for (const entry of queuedRounds(ctx.store.get()).filter((round) => mayBeSettled(ctx, round))) await settleRound(ctx, entry);
}

/** Whether the round `entry` of the pool `ctx` exists only for a decision, and the pool's last look saw every open pull request of it approved by a reviewer briefed with the run's Decisions. */
function mayBeSettled(ctx: PoolContext, entry: Entry): boolean {
  const open = openPulls(entry);
  const records = entry.boardRecords;
  const decisions = withoutBoardRecords(decisionsOf(entry.ticket.description) ?? "", records);
  return waitsOnlyForDecision(ctx.store.get(), entry) && open.length > 0 && open.every(({ url }) => {
    const read = ctx.pullReads.get(url);
    return read?.verdict === "approved" && isBriefedWith(ctx.reviewerMemory.looks.get(`${url}@${read.head}`)?.briefed, decisions, records);
  });
}

/** Ends the round `entry` of the pool `ctx` when the proof holds, unless a pass began filling slots while it was read. */
async function settleRound(ctx: PoolContext, entry: Entry): Promise<void> {
  const settlement = await settlementOf(ctx, entry);
  if (settlement !== null && !ctx.tickState.busy) end(ctx, entry.ticket.key, settlement);
}

/** The proof that settles the round `entry`, read afresh through `ctx` from the tracker and the code host, or null when any part of it is missing. */
async function settlementOf(ctx: PoolContext, entry: Entry): Promise<Omit<Settlement, "now"> | null> {
  const { key } = entry.ticket;
  const read = await textOf(ctx, key);
  if (read === null) return null;
  const records = boardRecordsOf(ctx.store.get(), key);
  const judged = { key, records, decisions: withoutBoardRecords(decisionsOf(read.description) ?? "", records), since: lastEndOf(ctx.store.get(), key)?.at ?? 0 };
  const pulls = await Promise.all(openPulls(entry).map(({ url }) => settledPull(ctx, judged, url)));
  const approved = pulls.filter((pull) => pull !== null);
  return approved.length === pulls.length ? { read, approved } : null;
}

/** The text of ticket `key` as the tracker of `ctx` holds it now, or null, after saying why. */
async function textOf(ctx: PoolContext, key: string): Promise<TicketRead | null> {
  const readAt = ctx.now();
  const text = await readOrSay(key, "its ticket's text", () => currentText(ctx, key));
  return text === null ? null : ticketReadOf(text, readAt);
}

/** The head of `url` when it is approved as `judged` asks and holds no feedback the run has not answered, else null. `ctx` is the pool. */
async function settledPull(ctx: PoolContext, judged: Judged, url: string): Promise<ApprovedPull | null> {
  const approved = await approvedAfter(ctx, judged, url);
  return approved !== null && await isAnswered(ctx, judged, url) ? approved : null;
}

/** The head of `url` when its reviewer, started with exactly the judged `decisions` of ticket `key`, the recorded entries (`records`) aside, approved it after that start, else null. `ctx` is the pool. */
async function approvedAfter(ctx: PoolContext, { key, decisions, records }: Judged, url: string): Promise<ApprovedPull | null> {
  const state = await readOrSay(key, `the reviews of ${url}`, () => ctx.codeHost.readReviewState(url, { fresh: true }));
  if (state === null) return null;
  const { head, reviews } = state;
  const look = ctx.reviewerMemory.looks.get(`${url}@${head}`);
  if (look === undefined || !isBriefedWith(look.briefed, decisions, records) || reviewVerdict(reviews, head) !== "convinced") return null;
  return (newestReviewOn(reviews, head)?.at ?? 0) > startOfLook(look) ? { url, head } : null;
}

/** Whether `url` of ticket `key` holds no review feedback newer than `since`, the run's last end, and no conflict: a settled round would leave either unread. `ctx` is the pool. */
export async function isAnswered(ctx: PoolContext, { key, since }: Pick<Judged, "key" | "since">, url: string): Promise<boolean> {
  const read = await readOrSay(key, `the feedback on ${url}`, async () => {
    const self = await ctx.ownLogin.readOnce(ctx.codeHost);
    return self === null ? null : readFeedbackOf(ctx, url, self);
  });
  return read !== null && feedbackSince([{ url, read }], since) === null;
}

/** What `read` answers, or null after saying that `what` of ticket `key` could not be read, so its round stays. */
export async function readOrSay<Read>(key: string, what: string, read: () => Promise<Read | null | undefined>): Promise<Read | null> {
  const answer = await attemptAsync(read);
  if (answer.ok && answer.value !== null && answer.value !== undefined) return answer.value;
  const why = answer.ok ? "there was no answer" : messageOf(answer.error).split("\n")[0];
  log(`${key}: ${what} could not be read (${why}), so its queued round stays`);
  return null;
}

/** Write the end of the round of `key` on the board `ctx` as `settlement` proves it, and say it in the board's log when the round was still there to end. */
function end(ctx: PoolContext, key: string, settlement: Omit<Settlement, "now">): void {
  const before = ctx.store.get();
  const after = endSettledRound(before, key, { ...settlement, now: ctx.now() });
  if (after === before) return;
  update(ctx, () => after);
  const named = settlement.approved.map(({ url, head }) => `${pullLabel(url)} at ${head.slice(0, 8)}`).join(" and ");
  log(`${key}: the reviewer read the newest decision and approved ${named}, so its Decisions round ended without a worker`);
}
