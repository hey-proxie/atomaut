// @ts-check
import { existsSync, readFileSync, statSync } from "node:fs";
import { basename, join } from "node:path";

import { attemptAsync } from "../../../lib/attempt.ts";
import type { Reply } from "../../../plugins/contracts/code-host/review.types.ts";
import { reviewVerdict as readVerdict } from "../../../review/review-verdict.ts";
import type { Verdict } from "../../../review/review-verdict.types.ts";
import { decisionsWithoutAutomatic } from "../../auto-answers/entry.ts";
import { isSamePull } from "../../board-view/pull-url.ts";
import { pullsOf } from "../../board-view/view-types-and-filters.ts";
import type { Question } from "../../decisions/answered-question.types.ts";
import { planDecisions } from "../../pool-ticket-text/pool-ticket-text.ts";
import type { Entry, Queue } from "../../queue/queue-entries-and-outcomes.ts";
import { decisionUnrecorded, plannerDecided, recordRereview, standoffRound, workerRoundEnded } from "../../queue/queue-standoff.ts";
import type { Decided, PlannerDecision } from "../../queue/queue-standoff.types.ts";
import { hasLogEvent } from "../../queue/run-log.ts";
import { isSamePullMoved } from "../../repo-moves/moves.ts";
import { startOfLook } from "../../reviewer-port/reviewer-memory-file.ts";
import type { Look } from "../../reviewer-port/reviewer-memory-file.types.ts";
import type { ReviewerPort, ReviewState } from "../../reviewer-port/reviewer-port.ts";
import { decisionVerdict, earlierBlock, isReviewPostedSince, reviewVerdict, standingBlock } from "../../reviewer-port/reviewer-port.ts";
import { parseStandoffDecision } from "../../round-limits/standoff-decision.ts";
import { disputedDecision } from "../../round-limits/standoff-dispute.ts";
import { STANDOFF_DECISION_FILE } from "../../round-limits/standoff-files.ts";
import { isRereviewComment, rereviewComment, standoffPlannerFeedback, standoffWorkerFeedback } from "../../round-limits/standoff-words.ts";
import type { PoolContext } from "../pool-context.types.ts";
import { log, messageOf, runPlace, update } from "../pool-state.ts";
import type { VerdictRef } from "./index.types.ts";
import { blockTextOf, REPLIES_KEPT, settleDecision } from "./pool-deciding.ts";
import type { AttachAmended, Found, Pending, RefusalGiven, RefusedBlock, RefusedBlockGiven, RefusedVerdict, ReReview, SameHeld, StandoffSettled } from "./pool-standoff.types.ts";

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

/** How the verdict door names the copy it keeps of a verdict it refuses (`keep_refused_verdict` in `pr-review-verdict.sh`): a verdict file with this name was refused by the door, and the reviewer's own was not. */
const REFUSED_PREFIX = "refused-";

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
const wasRecorded = (context: PoolContext, held: Entry | undefined, re: ReReview): boolean =>
  (held === undefined ? context.refusedHeads.has(memoOf(re)) : hasLogEvent(context.store.get(), held.ticket.key, (event) => event.kind === "rereview" && isSamePullMoved(context.store.get().repoMoves, event.url, re.url) && event.head === re.head && event.at >= re.since));

/** Whether the refused verdict of the re-review `re` is recorded already, by the pool `context`. It looks at no checkout, so it costs a sweep nothing. */
export const isRereviewRecorded = (context: PoolContext, re: ReReview): boolean => wasRecorded(context, heldBy(context, re.url), re);

/**
 * A RE-REVIEW THE VERDICT DOOR REFUSED IS RECORDED (A11-290): the `reviewer` of the head of `state`, the pull request at `url`, with a standing block has ended or is gone ({@link refusedBlockOf}), no second review was posted, and it left a verdict file written
 * since its look began. Its verdict and reasons are logged on the run that holds the pull request, as a `rereview` event ("rereview: still not convinced"), the stand-off is opened for a `not convinced` one (a `needs a decision` one opens none, and is put before a person by {@link decisionAskedOf}), and the result is commented on
 * the pull request. Once for each re-review: the log is what says it was done, or, for a pull request no run holds, the pool `context`'s memory of the sweep. `repliesSince` reads the worker's replies after the block, `keepAsk` is handed the refused verdict's text before the record is written,
 * since no later sweep reads the file again (HEY-82), and `markRefusedOver` marks the head's look once a refusal over an earlier commit's block is recorded (HEY-250).
 * A re-review that stays not convinced at an unchanged head is never lost: the verdict door keeps a copy of the verdict it refused, and this reads it once the reviewer has ended.
 * Replies that could not be read are not "no reply": whether the worker disputed a decision is unknown, so nothing is recorded on this sweep, and the next sweep asks again.
 * A comment already on the pull request says the re-review was recorded, after a restart or for a pull request no run holds, so it is not posted again.
 * @param context the pool
 * @param reviewer the reviewer of the head
 * @param given the pull request's address, the review state of the head, and the seams
 * @param given.url the pull request's address
 * @param given.state the review state of the head
 * @param given.seams the worker's replies (`repliesSince` reads them since a time, or null when they cannot be read), the refused ask's keeper (`keepAsk` keeps the refused verdict's text) and the refusal's mark (`markRefusedOver` marks a refusal over a block at an earlier commit)
 */
export async function recordRefusedRereview(context: PoolContext, reviewer: ReviewerPort, given: RefusalGiven): Promise<void> {
  const { url, state, seams } = given;
  const { head } = state;
  const block = await refusedBlockOf({ context, reviewer }, url, state);
  const look = context.reviewerMemory.looks.get(`${url}@${head}`);
  if (block === null || look === undefined) return;
  await recordRefusal({ context, reviewer, url, state, block, look, seams });
}

/**
 * Record the refused re-review of `rereview` once, when the door refused its verdict and the worker's replies can be read. The run is read again for the record, after the checkout and the replies were.
 * @param rereview what the sweep knows of the re-review
 */
async function recordRefusal(rereview: Pending): Promise<void> {
  const held = heldBy(rereview.context, rereview.url);
  const began = { url: rereview.url, head: rereview.state.head, since: rereview.look.at };
  if (wasRecorded(rereview.context, held, began)) return markIfNotConvinced(rereview);
  const refused = await refusedVerdictOf(rereview.reviewer, { pr: rereview.url, head: rereview.state.head }, rereview.look.at);
  if (refused === null || !isRecordedNow(rereview.block, refused.verdict, held)) return;
  const said = await rereview.seams.repliesSince(rereview.block.at);
  if (said === null) return;
  await recordAnswered(rereview, { refused, held: heldBy(rereview.context, rereview.url), began, said });
}

/**
 * Mark the head's look over an earlier block, when the door's refusal over it is a not-convinced one.
 * @param rereview what the sweep knows of the re-review
 */
async function markIfNotConvinced(rereview: Pending): Promise<void> {
  if (rereview.block.over !== undefined && await wasRefusedNotConvincedSince(rereview.reviewer, { pr: rereview.url, head: rereview.state.head }, rereview.look.at)) markBlockOver(rereview);
}

/**
 * Keep the refused verdict's text and record the re-review, unless a comment on the pull request says it was recorded already.
 * @param rereview what the sweep knows of the re-review
 * @param found the refused verdict, the run that holds the pull request, and the replies
 */
async function recordAnswered(rereview: Pending, found: Found): Promise<void> {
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
  const replies = said.filter(({ text }) => !isRereviewComment(text));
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
function markBlockOver(rereview: Pending): void {
  if (rereview.block.over !== undefined) rereview.seams.markRefusedOver(rereview.block.over);
}

/**
 * The block a verdict of the head of `state`, the pull request at `url`, may have been refused over, once the `reviewer` of the pool `context` has ended or is gone; null when there is none to record. A block posted at the head needs a re-review of it
 * (`reviewerRereviewed`). One at an earlier commit, among `reviews`, needs none: a head rebased with an equal patch keeps the block there, and its first reviewer was already refused (HEY-250). That one is not asked for again once the look says it was
 * recorded (`refusedOver`), which also stops the retry of the refused verdict and lets an answer summon a re-review.
 * @param deps the pool and the reviewer
 * @param deps.context the pool
 * @param deps.reviewer the reviewer of the head
 * @param url the pull request's address
 * @param state the review state of the head
 * @param state.head the commit the review is of
 * @param state.reviews the reviews of the pull request
 */
async function refusedBlockOf({ context, reviewer }: RefusedBlockGiven, url: string, { head, reviews }: ReviewState): Promise<RefusedBlock | null> {
  const key = `${url}@${head}`;
  const posted = standingBlock(reviews, head);
  const block = posted ?? earlierBlock(reviews, head);
  const look = context.reviewerMemory.looks.get(key);
  if (look === undefined || block === null) return null;
  const owed = posted === null ? look.refusedOver === undefined : context.reviewerRereviewed.has(key);
  if (!owed || await reviewer.settled({ pr: url, head }) === "working") return null;
  return { at: block.at, ...(posted === null && { over: block.commit }) };
}

/**
 * Whether the refused `verdict` is one the board records over `block`: over a block at an earlier commit only a `not-convinced` one, and only once the run `held`, which holds the pull request, has finished, since a stand-off opens on a finished run alone and no
 * other path would find the block at this head later (HEY-250). PURE.
 */
const isRecordedNow = (block: RefusedBlock, verdict: Verdict, held: Entry | undefined): boolean => block.over === undefined || (verdict === "not-convinced" && (held === undefined || held.phase === "finished"));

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

/** Whether the door refused a verdict of the `reviewer` for `ref` that was written since `since`: the head is then the stand-off's, and no unposted verdict of it (HEY-145). */
export const wasRefusedSince = async (reviewer: ReviewerPort, ref: VerdictRef, since: number): Promise<boolean> => await refusedVerdictOf(reviewer, ref, since) !== null;

/** Whether the door refused a `not convinced` of the `reviewer` for `ref` that was written since `since`: the only refusal the board records over a block at an earlier commit (HEY-250). */
export async function wasRefusedNotConvincedSince(reviewer: ReviewerPort, ref: VerdictRef, since: number): Promise<boolean> {
  const refused = await refusedVerdictOf(reviewer, ref, since);
  return refused?.verdict === "not-convinced";
}

/**
 * The verdict file the door refused, when it was written since the re-review began (`since`) and carries a verdict: its text and its word. Null otherwise. A reviewer's own file that the door never saw (it ended without calling it) is no refusal,
 * so only the door's copy is read.
 * @param reviewer the reviewer whose verdict file is read
 * @param ref the pull request and the head
 * @param ref.pr the pull request's address
 * @param ref.head the commit the re-review looked at
 * @param since when the re-review began
 */
async function refusedVerdictOf(reviewer: ReviewerPort, ref: VerdictRef, since: number): Promise<RefusedVerdict | null> {
  const file = await reviewer.verdictFileOf(ref);
  return file === null || !basename(file).startsWith(REFUSED_PREFIX) ? null : readRefusedVerdict(file, since);
}

/**
 * The verdict in a refused verdict file written since `since`, or null when it is unreadable, too old, or carries none.
 * @param file the refused verdict file
 * @param since when the re-review began
 */
function readRefusedVerdict(file: string, since: number): RefusedVerdict | null {
  try {
    return verdictWrittenSince(file, since);
  } catch {
    return null;
  }
}

/**
 * The verdict in the file when it was written since `since` and carries one, else null.
 * @param file the refused verdict file
 * @param since when the re-review began
 */
function verdictWrittenSince(file: string, since: number): RefusedVerdict | null {
  if (statSync(file).mtimeMs < since) return null;
  const text = readFileSync(file, "utf8");
  const { verdict } = readVerdict(text);
  return verdict === "unrecognised" || verdict === "none" ? null : { text, verdict };
}

/**
 * The verdict that asks a person to decide of the pull request at `url` and the head of `state` (HEY-82), as the pool `context` knows it, or null: the reviewer's `needs a decision` review posted there, or the one the door would not post (a second review at an equal patch), as
 * the head's look kept it. An approval of the head ends the question.
 */
export function decisionAskedOf(context: PoolContext, url: string, state: ReviewState): Question | null {
  const { head, reviews } = state;
  const posted = decisionVerdict(reviews, head);
  if (posted?.body !== undefined) return { text: posted.body, at: posted.at };
  return reviewVerdict(reviews, head) === "convinced" ? null : keptQuestionOf(context.reviewerMemory.looks.get(`${url}@${head}`), reviews, head);
}

/** The question the `look` of `head` keeps for a verdict the door would not post: the ask itself, or one a person's answer summoned a start over, with none of the `reviews` posted at the head since (HEY-466). */
function keptQuestionOf(look: Look | undefined, reviews: ReviewState["reviews"], head: string): Question | null {
  if (look?.asked !== undefined) return { text: look.asked, at: look.askedAt ?? look.at };
  const answered = look?.answeredAsk;
  return look === undefined || answered === undefined || isReviewPostedSince(reviews, head, startOfLook(look)) ? null : answered;
}

/**
 * Whether the stand-off of `entry` is still at the head its pull request has, and the deciding agent has not overridden it.
 * @param entry the run whose stand-off is read
 * @param standoff the stand-off of the run
 */
const isStandoffAtHead = (entry: Entry, standoff: NonNullable<Entry["standoff"]>): boolean =>
  entry.pullHeads?.[standoff.url]?.head === standoff.head && standoff.planner?.decision !== "overridden";

/**
 * Routes the open stand-off of a finished run, once for each head (A11-290): a round of the deciding agent when the worker's reply disputes a decision of the plan or the ticket, or the board opened the stand-off itself for a block the worker contested
 * (A11-553), on every machine whether or not `tickets.planner` is set, else a round of the worker, which carries the re-reviewer's reasons. A stand-off the deciding agent has decided goes to the worker, with what it decided, unless it overrode the review: that
 * block was a defect and the re-review is the round that follows. Returns whether a round was queued; the stand-off of a head the pull request has left is not routed (the heads' record settles it).
 * The deciding agent is asked only when the worker's reply disputes a decision, since only it can change one, so a dispute goes to it and nothing else does.
 * @param context the pool
 * @param entry the run whose stand-off is routed
 */
export function didStartStandoffRound(context: PoolContext, entry: Entry): boolean {
  const { standoff } = entry;
  if (standoff === undefined || !isRoutableStage(standoff.stage) || !isStandoffAtHead(entry, standoff)) return false;
  const disputed = standoff.stage === "open" ? decisionAtIssue(context, entry, standoff) : null;
  const stage = disputed === null ? "worker" : "planner";
  log(`${entry.ticket.key}: ${standoff.url} stayed not convinced at ${standoff.head.slice(0, 8)}; the stand-off goes to ${stage === "planner" ? `the deciding agent (${disputed})` : "the worker"}`);
  update(context, (queue) => standoffRound(queue, entry.ticket.key, { stage, feedback: stage === "planner" ? standoffPlannerFeedback(standoff) : standoffWorkerFeedback(standoff), now: context.now() }));
  return true;
}

/**
 * Whether a stand-off at this stage can be routed to a round: it is still open, or the planner has decided it and
 * the round has not run yet. PURE.
 * @param stage the stand-off's stage
 * @returns whether the stand-off can be routed
 */
function isRoutableStage(stage: NonNullable<Entry["standoff"]>["stage"]): boolean {
  return stage === "open" || stage === "planned";
}

/**
 * What makes a stand-off a dispute for the deciding agent, in words, or null when it is none (A11-290, A11-553): the worker kept its code and answered a stale block (a stand-off the board opened itself), the ticket's Decisions changed and the re-review, which
 * had them, stayed not convinced (a reviewer that denies a Decision it was given is the deciding agent's to answer at once), or the worker's reply disputes a decision of the plan or the ticket.
 * @param context the pool
 * @param entry the run whose stand-off is read
 * @param standoff the stand-off of the run
 */
function decisionAtIssue(context: PoolContext, entry: Entry, standoff: NonNullable<Entry["standoff"]>): string | null {
  if (standoff.contested === true) return "the worker contests the review and pushed nothing";
  if (standoff.decisions !== null) return "the ticket's Decisions changed and the re-review stayed not convinced";
  const disputed = disputedDecision(standoff.reply === null ? [] : [standoff.reply], [planDecisions(context, entry.ticket.key) ?? "", decisionsWithoutAutomatic(entry.ticket.description) ?? ""]);
  return disputed === null ? null : `the worker's reply disputes a decision: ${disputed}`;
}

/**
 * The deciding agent's round ended `reviewed`: its decision is read from the run's folder. An `amended` one first attaches the amended plan (`attachAmended`, which answers null once it is attached, else the words that refuse it); an `overridden` one passes the
 * board's two guards first and is taken as `upheld`, with the guard's words, when either trips (A11-553). The decision is then written into the ticket's Decisions, whichever it is, and the round ends. Answers the decision for the caller to end the run with and record,
 * and whether the ticket holds it, or the refusal.
 * The re-review is left to the sweep: the plan's decisions are in the re-review's brief and its look, so an amended decision is a new answer and the reviewer re-reviews bound by it.
 * @param context the pool
 * @param entry the run whose planner round ended
 * @param attachAmended attaches the amended plan, answering null once it is attached or the words that refuse it
 */
export async function settlePlannerRound(context: PoolContext, entry: Entry, attachAmended: AttachAmended): Promise<StandoffSettled> {
  const read = decisionOf(runPlace(context, entry).dir);
  if (typeof read === "string") return { refused: read };
  if (read.decision === "amended") {
    const refused = await attachAmended();
    if (refused !== null) return { refused };
  }
  return { decided: await settleDecision(context, entry, read) };
}

/**
 * What the deciding agent's round wrote in {@link STANDOFF_DECISION_FILE}, or why it is no decision. An amended one is judged on its plan folder later, when the plan is attached.
 * @param directory the run's folder
 */
function decisionOf(directory: string): PlannerDecision | string {
  const path = join(directory, STANDOFF_DECISION_FILE);
  return existsSync(path) ? parsedDecision(path) : `the planner's round wrote no ${STANDOFF_DECISION_FILE}`;
}

/**
 * The decision the file holds, or why it cannot be read.
 * @param path the decision file
 */
function parsedDecision(path: string): PlannerDecision | string {
  try {
    return parseStandoffDecision(readFileSync(path, "utf8"), path);
  } catch (error) {
    return `${path} cannot be read (${messageOf(error).split("\n", 1)[0]})`;
  }
}

/** The deciding agent's round ended with `decided`: record it on the run, which has finished by now, with whether the ticket's Decisions hold it. `context` is the pool and `key` the run's ticket. */
export function recordPlannerDecision(context: PoolContext, key: string, decided: Decided): void {
  const planned = (queue: Queue): Queue => plannerDecided(queue, key, { decision: decided.decision, now: context.now() });
  update(context, (queue) => (decided.recorded ? planned(queue) : decisionUnrecorded(planned(queue), key)));
}

/**
 * The worker's round for the stand-off ended: both routes that apply have ended.
 * @param context the pool
 * @param key the run's ticket
 */
export const recordWorkerRoundEnded = (context: PoolContext, key: string): void => update(context, (queue) => workerRoundEnded(queue, key));
