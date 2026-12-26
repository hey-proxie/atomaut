/**
 * A queued Decisions round that a review has already settled ends with no worker (HEY-325). When a reviewer that was briefed with the ticket's present Decisions approves the head, the round has nothing left to do, and while it waits for a slot the
 * board holds the approved pull request out of the merge queue. The proof is what the reviewer was briefed with, not when it posted: one started before the decision can post after it. Doubt keeps the round.
 *
 * @module
 */
import type { RoundRead } from "./settled-by-approval.types.ts";
import { attemptAsync } from "../../lib/attempt.ts";
import { pullLabel } from "../board-view/pull-label.ts";
import { openPulls } from "../board-view/view-types-and-filters.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { currentText } from "../pool-reviewers/pool-held-text.ts";
import { feedbackSince } from "../pool-settle/pool-outcome.ts";
import { log, messageOf, update } from "../pool/pool-state.ts";
import type { Entry } from "../queue/queue-entries-and-outcomes.ts";
import { endSettledRound, lastEndOf, queuedRounds, isWaitingOnlyForDecision } from "../queue/queue-round-pulls.ts";
import { readFeedbackOf } from "../pull-reading/read-feedback.ts";
import { newestReviewOn, reviewVerdict, startOfLook } from "../reviewer-port/reviewer-port.ts";
import { decisionsOf } from "../decisions/ticket-decisions.ts";
import { ticketReadOf } from "../ticket-source/ticket-read.ts";
import type { Judged, ReadAttempt } from "./settled-by-approval.types.ts";
import type { Settlement } from "../queue/queue-round-pulls.types.ts";
import type { ApprovedPull } from "../queue/run-log.types.ts";
import type { TicketRead } from "../ticket-source/ticket-read.types.ts";
import { boardRecordsOf, withoutBoardRecords } from "../decisions/board-records.ts";
import { readAnswered, readMissed } from "../repeated-reads/board-reads.ts";

/**
 * Whether a reviewer briefed with `briefed` was given `decisions`, the recorded entries `records` aside; false when what it was given is not known.
 * @param briefed the Decisions the reviewer was briefed with
 * @param decisions the ticket's Decisions, without the board's own entries
 * @param records the entries the board wrote for the record alone
 */
const isBriefedWith = (briefed: string | undefined, decisions: string, records: readonly string[] | undefined): boolean => briefed !== undefined && withoutBoardRecords(briefed, records) === decisions;

/**
 * End every queued Decisions round whose open pull requests a reviewer has approved since reading the newest decision. A round with no such approval on the pool's last read costs no request. Nothing is done while a pass is filling slots, which
 * chose its starts from the queue as it was.
 *
 * @param context the pool
 */
export async function settleApprovedDecisionRounds(context: PoolContext): Promise<void> {
  if (context.tickState.busy) return;
  const rounds = queuedRounds(context.store.get()).filter((round) => canBeSettled(context, round));
  for (const entry of rounds) await settleRound(context, entry);
}

/**
 * Whether the round `entry` of the pool `context` exists only for a decision, and the pool's last look saw every open pull request of it approved by a reviewer briefed with the run's Decisions.
 * @param context the pool
 * @param entry the queued round's run
 */
function canBeSettled(context: PoolContext, entry: Entry): boolean {
  const open = openPulls(entry);
  const records = entry.boardRecords;
  const decisions = withoutBoardRecords(decisionsOf(entry.ticket.description) ?? "", records);
  return isWaitingOnlyForDecision(context.store.get(), entry) && open.length > 0 && open.every(({ url }) => {
    const read = context.pullReads.get(url);
    return read?.verdict === "approved" && isBriefedWith(context.reviewerMemory.looks.get(`${url}@${read.head}`)?.briefed, decisions, records);
  });
}

/**
 * Ends the round `entry` of the pool `context` when the proof holds, unless a pass began filling slots while it was read.
 * @param context the pool
 * @param entry the queued round's run
 */
async function settleRound(context: PoolContext, entry: Entry): Promise<void> {
  const settlement = await settlementOf(context, entry);
  if (settlement !== null && !context.tickState.busy) end(context, entry.ticket.key, settlement);
}

/**
 * The proof that settles the round `entry`, read afresh through `context` from the tracker and the code host, or null when any part of it is missing.
 * @param context the pool
 * @param entry the queued round's run
 */
async function settlementOf(context: PoolContext, entry: Entry): Promise<Omit<Settlement, "now"> | null> {
  const { key } = entry.ticket;
  const read = await textOf(context, key);
  if (read === null) return null;
  const records = boardRecordsOf(context.store.get(), key);
  const judged = { key, records, decisions: withoutBoardRecords(decisionsOf(read.description) ?? "", records), since: lastEndOf(context.store.get(), key)?.at ?? 0 };
  const pulls = await Promise.all(openPulls(entry).map(({ url }) => settledPull(context, judged, url)));
  const approved = pulls.filter((pull) => pull !== null);
  return approved.length === pulls.length ? { read, approved } : null;
}

/**
 * The text of ticket `key` as the tracker of `context` holds it now, or null, after saying why.
 * @param context the pool
 * @param key the ticket's key
 */
async function textOf(context: PoolContext, key: string): Promise<TicketRead | null> {
  const readAt = context.now();
  const text = await readOrSay(context, { key, what: "its ticket's text", service: "linear" }, async () => (await currentText(context, key)) ?? null);
  return text === null ? null : ticketReadOf(text, readAt);
}

/**
 * The head of `url` when it is approved as `judged` asks and holds no feedback the run has not answered, else null.
 * @param context the pool
 * @param judged the run's ticket, its Decisions and when it last ended
 * @param url the pull request
 */
async function settledPull(context: PoolContext, judged: Judged, url: string): Promise<ApprovedPull | null> {
  const approved = await approvedAfter(context, judged, url);
  return approved !== null && await isAnswered(context, judged, url) ? approved : null;
}

/**
 * The head of `url` when its reviewer, started with exactly the judged `decisions` of ticket `key`, the recorded entries (`records`) aside, approved it after that start, else null.
 * @param context the pool
 * @param judged the run's ticket, its Decisions and when it last ended
 * @param url the pull request
 */
async function approvedAfter(context: PoolContext, judged: Judged, url: string): Promise<ApprovedPull | null> {
  const { key, decisions, records } = judged;
  const state = await readOrSay(context, { key, what: `the reviews of ${url}` }, () => context.codeHost.readReviewState(url, { fresh: true }));
  if (state === null) return null;
  const { head, reviews } = state;
  const look = context.reviewerMemory.looks.get(`${url}@${head}`);
  if (look === undefined || !isBriefedWith(look.briefed, decisions, records) || reviewVerdict(reviews, head) !== "convinced") return null;
  return (newestReviewOn(reviews, head)?.at ?? 0) > startOfLook(look) ? { url, head } : null;
}

/**
 * Whether `url` of ticket `key` holds no review feedback newer than `since`, the run's last end, and no conflict: a settled round would leave either unread.
 * @param context the pool
 * @param judged the ticket's key and the time its run last ended
 * @param url the pull request
 */
export async function isAnswered(context: PoolContext, judged: Pick<Judged, "key" | "since">, url: string): Promise<boolean> {
  const { key, since } = judged;
  const read = await readOrSay(context, { key, what: `the feedback on ${url}` }, async () => {
    const self = await context.ownLogin.readOnce(context.codeHost);
    return self === null ? null : readFeedbackOf(context, url, self);
  });
  return read !== null && feedbackSince([{ url, read }], since) === null;
}

/** What `read` answers, or null after telling the rule of repeated reads of `context` that `what` of ticket `key`, a read of `service`, could not be read, so its round stays. */
export async function readOrSay<Read>(context: PoolContext, { key, what, service = "github" }: RoundRead, read: ReadAttempt<Read>): Promise<Read | null> {
  const answer = await attemptAsync(read);
  const counted = `round ${key} ${what}`;
  if (answer.ok && answer.value !== null) {
    readAnswered(context, counted);
    return answer.value;
  }
  const why = answer.ok ? "there was no answer" : messageOf(answer.error).split("\n", 1)[0];
  readMissed(context, { key: counted, service, words: `${key}: ${what} could not be read (${why}), so its queued round stays`, undone: "queued rounds are not checked for being settled" });
  return null;
}

/**
 * Write the end of the round of `key` on the board `context` as `settlement` proves it, and say it in the board's log when the round was still there to end.
 * @param context the pool
 * @param key the round's ticket key
 * @param settlement the proof that settles the round
 */
function end(context: PoolContext, key: string, settlement: Omit<Settlement, "now">): void {
  const before = context.store.get();
  const after = endSettledRound(before, key, { ...settlement, now: context.now() });
  if (after === before) return;
  update(context, () => after);
  const named = settlement.approved.map(({ url, head }) => `${pullLabel(url)} at ${head.slice(0, 8)}`).join(" and ");
  log(`${key}: the reviewer read the newest decision and approved ${named}, so its Decisions round ended without a worker`);
}
