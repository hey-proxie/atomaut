/**
 * Split out of `src/ticket-mode/pool-reviewers.ts` so every part stays within 500 lines (max-lines burndown, module 52 declarations).,Moved: FreshStart, HOW_ANSWERED, MAX_ASK_QUOTED, MAX_REPLIES_QUOTED, MAX_REPOST_ATTEMPTS, NOT_ON_PULL, NO_VERDICT_FILE, REFUSED_TWICE, SESSION_AUTHOR, StuckDialog, VERDICT_RETRY_MS, VerdictCycle, bodyChangeSince, changedLines, closeEndedReviewer, closeRefusedReviewer, decisionsChangeSince, endedWithoutReview, firstReviewKind, forgetClosedRefusals, forgetGreen, forgetPostedHead, forgetRefusalsExcept, forgetReviewWaits, forgetUnlistedReads, greenSeenOf, keepRefusedAsk, keepRefusedOver, knowsPlan, noFileGivenUp, noteGreen, ownerOf, planChangeSince, readForLook, refusalNoteOf, refusalsOf, repostedGivenUp, rereviewable, retryVerdict, reviewToAnswer, sayOnce, scheduleRetry, sessionAnswersSince, showStartRefusals, startFreshReviewer, stoppedDialog, tookOverOf, unclaimedNoteOf, unpostedLine, unreviewedAtCap, verdictGivenUp, waitsForRoom. The reasoning each declaration carries moved with it.
 */
// @ts-check

import { readFileSync } from "node:fs";
import {
  decisionVerdict, earlierBlock, type Look, type Repost, type ReviewerPort, type ReviewState,
  mayBeAnswered, reviewPostedAt, reviewVerdict, splitHeadKey, standingBlock,
} from "./reviewer-port.ts";
import { log, messageOf, update } from "./pool-state.ts";
import { onlyApprovalRed } from "./pool-approval-coverage.ts";
import { type Entry } from "./queue/queue-entries-and-outcomes.ts";
import { recordReviewerRefusal } from "./queue/queue-reviewer-refusal.ts";
import { rereviewAtCap } from "./queue/queue-rereview.ts";
import {
  answersSince, loadAnswers, MAX_RESULT_CHARS, sessionAnswersPath,
} from "./session-answers.ts";
import { diffLines } from "./board-view/ticket-change.ts";
import { type PoolContext } from "./pool-context.ts";
import { type PullRead } from "./board-view/pull-review-state.ts";
import { pullsOf } from "./board-view/view-types-and-filters.ts";
import { pullLabel } from "./board-view/pull-label.ts";
import { redactForLog } from "./pane-redact.ts";
import { decisionsOf } from "./ticket-decisions.ts";
import { isPlanUnreadable, planDecisions } from "./pool-ticket-text.ts";
import { heldBy } from "./pool-standoff.ts";
import { reviewVerdict as verdictOfText } from "../review-verdict.ts";
import { asksNothingOfReviewer } from "./standoff-words.ts";
import { carryEqualPatchApproval } from "./pool-equal-patch.ts";
import type { Review } from "../plugins/contracts/code-host.ts";
import type {
  ReviewBodyLine, ReviewBrief, ReviewerDialog, ReviewerRef, ReviewerReply,
} from "../plugins/contracts/reviewer.ts";
import { attempt } from "../lib/attempt.ts";
import {
  bodyOf, briefOf, rememberReviewers, reviewLabel, reviewerWait,
} from "./pool-reviewers-m1.ts";
import type { ReviewedHead, StartAnswer, StartKind } from "./pool-reviewers-m1.ts";

/**
 * The attempts the pool makes to post a reviewer's verdict that is not on its pull request, per head (A11-83): a re-post of the verdict file, or the
 * one prompt to a reviewer that ended without a file. Past them the failure is said on the run, and nothing is posted again: a review cannot be taken back.
 */
export const MAX_REPOST_ATTEMPTS = 3;

/** What a run says when its reviewer ended without writing a verdict file for its head (A11-83). */
const NO_VERDICT_FILE = "the reviewer ended without writing a verdict file";

/** What a run says of a head the pool gave up on with no reason recorded. */
export const NOT_ON_PULL = "the verdict is not on the pull request";

/**
 * How long after the pool gives up on a head's verdict it starts the cycle again with a fresh reviewer (A11-485): the arm bot's re-ask interval, and well inside the thirty minutes after which an unmoved wait
 * fires `unrouted-human-wait`. A missing review is no item of the escalation list, so no person is waited on for it: the pool retries for as long as the head is the pull request's and the pull request is open.
 */
export const VERDICT_RETRY_MS = 15 * 60_000;

/** The most replies a re-review's prompt quotes, the newest: the prompt is one argument of one herdr call, and a head with a long thread must still be asked. */
export const MAX_REPLIES_QUOTED = 10;

/** Who a re-review is told wrote what the person's session answered (HEY-100). */
const SESSION_AUTHOR = "the person's session";

/** The most of a session ask a re-review quotes, so a long one does not push its answer past {@link MAX_RESULT_CHARS}. */
const MAX_ASK_QUOTED = 1000;

/** A dialog a reviewer is stopped on (A11-496): its first line, and whether one fresh reviewer may be tried in its place. */
export type StuckDialog = Readonly<{ first: string; restart: boolean }>;

/** How many refusals in a row, for the same reason, ask a person (A11-241): the first is said on the pull request's own line, the second is Needs you. */
const REFUSED_TWICE = 2;

/**
 * What a cycle of attempts at a head's verdict is after: a first review's, or a re-review's, whose head already carries the review it answers (HEY-145). `posted` says whether that verdict is among the reviews, `fileOf` is the verdict file
 * that may be posted for it, `brief` is what a prompt says, `startFresh` starts a new reviewer for it, looking again first, and `handedOver` says another path owns the head now. `since` marks a re-review's repost record as its own.
 */
export type VerdictCycle = Readonly<{
  port: ReviewerPort; url: string; state: ReviewState; since?: number;
  posted: (reviews: ReviewState["reviews"]) => boolean; fileOf: () => string | null; brief: () => Promise<ReviewBrief>; handedOver: () => boolean;
  startFresh: (how: FreshStart) => Promise<StartAnswer>;
}>;

/** What a cycle asks of a fresh start: whether herdr's refusal of it `counts`, and a last look of its own (`stillOwed`). */
export type FreshStart = Readonly<{ counts: boolean; stillOwed?: () => boolean }>;

/** The first review of a head (A11-119): recorded in `reviewerStarted`, under the key `reviewerDropped` has always held it by. */
export const firstReviewKind = async (ctx: PoolContext, url: string, state: ReviewState): Promise<Omit<StartKind, "counts">> =>
  ({ recorded: ctx.reviewerStarted, droppedKey: (key) => key, says: "for", brief: await briefOf(ctx, url, state), adopts: true, body: bodyOf(state) });

/** The words for each part of {@link AnsweredBy} that can answer a review, in the order they are said. */
export const HOW_ANSWERED = [["changed", "by editing the description"], ["decided", "by a change to the ticket's Decisions"], ["amended", "by the planner's amendment of a decision"], ["session", "by the session's answer to an ask"]] as const;

/**
 * The refusals bookkeeping a look of the head of `on` does before anything else: an equal-patch approval carried for the head stands as its verdict, and a
 * refusal of an earlier head, or of a head whose review is posted unless the reviewer may answer it, is over (HEY-152, HEY-241).
 */
export async function refusalsOf(on: ReviewedHead): Promise<Readonly<{ carried: boolean; posted: boolean }>> {
  const { ctx, url, state } = on;
  const head = state.head;
  // An approval that stands at an equal patch of this head (a rebase onto main after the pull request below merged) is the head's verdict (A11-482): it is posted for every rule below, so no reviewer starts and none is owed a verdict.
  const carried = await carryEqualPatchApproval(ctx, url, state, () => rememberReviewers(ctx));
  const posted = carried || reviewPostedAt(state.reviews, head);
  // A refusal of an earlier head is over (A11-241), and so is one of a head whose review is posted, unless the reviewer blocked it or asks a decision on it: a re-review may yet be asked for, and its refusals count.
  const needsNoStart = posted && !mayBeAnswered(reviewVerdict(state.reviews, head));
  if (forgetRefusalsExcept(ctx, url, needsNoStart ? null : `${url}@${head}`)) rememberReviewers(ctx);
  return { carried, posted };
}

/** Closes the ended `reviewer` of the head of `state`, the pull request at `url`, once its refusal over an earlier block is recorded in the pool `ctx` (HEY-250): an idle pane holds host room, and no re-review starts while one is live. */
export async function closeRefusedReviewer({ ctx, reviewer, url, state }: ReviewedHead): Promise<void> {
  const ref = { pr: url, head: state.head };
  const look = ctx.reviewerMemory.looks.get(`${url}@${state.head}`);
  if (look?.refusedOver === undefined || earlierBlock(state.reviews, state.head) === null) return;
  if (await reviewer.live(ref)) await closeEndedReviewer(reviewer, ref);
}

/** Keeps on the look of the head `key`, in the pool `ctx`, the `commit` of the block its verdict was refused over (HEY-250). */
export function keepRefusedOver(ctx: PoolContext, key: string, commit: string): void {
  const look = ctx.reviewerMemory.looks.get(key);
  if (look === undefined) return;
  ctx.reviewerMemory.looks.set(key, { ...look, refusedOver: commit });
  rememberReviewers(ctx);
}

/**
 * The green bookkeeping of a look of the head of `on`: a head `startable` says a reviewer may be started for, once its checks have settled, is noted green,
 * and every other look forgets the head's green unless `posted` says its review is up.
 */
export function greenSeenOf(on: ReviewedHead, { posted, startable }: Readonly<{ posted: boolean; startable: boolean }>): void {
  const { ctx, url, state } = on;
  const key = `${url}@${state.head}`;
  if (startable && state.settled) noteGreen(ctx, key);
  else forgetGreen(ctx, url, posted || !state.settled ? null : key);
}

/** Closes through `port` the reviewer for `ref` that has ended; one still working is left as it is, and a refusal is said. */
export async function closeEndedReviewer(port: ReviewerPort, ref: ReviewerRef): Promise<void> {
  const answer = await port.close(ref);
  if ("refusal" in answer) log(answer.refusal);
}

/**
 * A head the pool `ctx` gave up on in `cycle` (A11-485): before its retry time the line says when it is; from then, while the pull request is open, the cycle starts again with a fresh reviewer, its attempts counted from none, so it has its own prompt and its own
 * reposts. Recorded BEFORE the start, as every start is. A refused start is scheduled again, and is not counted as herdr's refusal of the head (`counts: false`): two refused retries must not hand the head to a person.
 * A pull request GitHub shows merged or closed owes no verdict, and nothing is said; its memory is forgotten when it is retired. While the reviewer still works, or the pull request cannot be read, the line and its retry time stay,
 * so a retry that stays overdue is still seen by the `unrouted-human-wait` signal. A retry the pool finds it owes nothing after all, looking again right before the start (A11-519), starts nothing: a review posted meanwhile ends
 * the head's record, and anything else keeps the retry as it stood, looked at again on the next sweep. The verdict file the head has does not stop it: that file was given up on, and the fresh reviewer writes its own.
 */
export async function retryVerdict(ctx: PoolContext, cycle: VerdictCycle, { reason, retryAt }: Readonly<{ reason: string; retryAt: number }>): Promise<string | null> {
  const { port, url, state } = cycle;
  const key = `${url}@${state.head}`;
  if (ctx.now() < retryAt) return unpostedLine(reason, retryAt);
  if (await port.settled({ pr: url, head: state.head }) === "working") return unpostedLine(reason, retryAt);
  const pull = await ctx.codeHost.readPullState(url);
  if (pull === null) return unpostedLine(reason, retryAt);
  if (pull !== "OPEN") return null;
  const before = ctx.reviewerReposts.get(key);
  ctx.reviewerReposts.set(key, { attempts: 0, ...ownerOf(cycle) });
  const started = await cycle.startFresh({ counts: false });
  if (started.skipped === "posted") return null;
  if (started.skipped !== undefined) {
    if (before !== undefined) ctx.reviewerReposts.set(key, before);
    return unpostedLine(reason, retryAt);
  }
  if (started.refusal !== null) return scheduleRetry(ctx, url, key, { reason: `a fresh reviewer could not be started: ${started.refusal}` });
  log(`${url}: the verdict at ${state.head.slice(0, 8)} was still not posted, so a fresh reviewer was started for it`);
  return null;
}

/** Records when the pool next starts a fresh reviewer for a head it gave up on, with the reason it gave up, and answers the line the run says (A11-485). On disk, so a restart keeps it. A head whose question a person has now answered (HEY-82) is owed it at once, with no `wait`. */
export function scheduleRetry(ctx: PoolContext, url: string, key: string, { reason, wait = VERDICT_RETRY_MS }: Readonly<{ reason: string; wait?: number }>): string {
  const retryAt = ctx.now() + wait;
  ctx.reviewerReposts.set(key, { ...ctx.reviewerReposts.get(key) ?? { attempts: MAX_REPOST_ATTEMPTS }, reason, retryAt });
  rememberReviewers(ctx);
  log(`${url}: the verdict at ${splitHeadKey(key).head.slice(0, 8)} is not posted (${reason}), so a fresh reviewer is started for it at ${new Date(retryAt).toISOString()}`);
  return unpostedLine(reason, retryAt);
}

/** The line a run says for a head whose verdict is not posted, with the time the pool next starts a fresh reviewer for it (UTC), when one is scheduled. PURE. */
const unpostedLine = (reason: string, retryAt?: number): string =>
  `verdict not posted: ${reason}${retryAt === undefined ? "" : `; the pool starts a fresh reviewer for it at ${new Date(retryAt).toISOString().slice(11, 16)} UTC`}`;

/** Forgets, in the pool `ctx`, the repost record of `url` at `head`, whose review was posted while a fresh reviewer was owed it, and says so: the head owes nothing (A11-519). */
export function forgetPostedHead(ctx: PoolContext, url: string, head: string): void {
  if (ctx.reviewerReposts.delete(`${url}@${head}`)) rememberReviewers(ctx);
  log(`${url}: a review at ${head.slice(0, 8)} was posted meanwhile, so no fresh reviewer is started`);
}

/**
 * One `cycle` of attempts at a head's verdict (A11-83, A11-459): the reason the pool `ctx` gives up on it, or null while an attempt is still to come or the reviewer is working.
 */
export async function verdictGivenUp(ctx: PoolContext, cycle: VerdictCycle): Promise<string | null> {
  const { port, url, state } = cycle;
  const { head } = state;
  const { reviewerReposts } = ctx;
  const ref = { pr: url, head };
  const key = `${url}@${head}`;
  const repost = reviewerReposts.get(key) ?? { attempts: 0 };
  const recordRepost = (next: Repost) => {
    reviewerReposts.set(key, { ...next, ...ownerOf(cycle) });
    rememberReviewers(ctx);
  };
  if (repost.attempts >= MAX_REPOST_ATTEMPTS) return repost.reason ?? NOT_ON_PULL;
  if (await port.settled(ref) === "working" || cycle.handedOver()) return null;
  // The reviewer has ended: its review may have been posted since the sweep read the pull request (the code host shares one read among a sweep's readers), so it is read afresh before anything is posted again (A11-365).
  const fresh = await ctx.codeHost.readReviewState(url, { fresh: true });
  if (fresh !== null && fresh.head === head && cycle.posted(fresh.reviews)) return null;
  const file = cycle.fileOf();
  if (file === null) return noFileGivenUp(ctx, { cycle, ref, repost, record: recordRepost });
  return repostedGivenUp(ctx, { cycle, ref, file, repost, record: recordRepost });
}

/** What a repost record carries to say whose it is (HEY-145), from the `since` of its cycle: nothing for a first review's. PURE. */
const ownerOf = ({ since }: VerdictCycle): Pick<Repost, "since"> => (since === undefined ? {} : { since });

/**
 * What the pool `ctx` does when a head's verdict `cycle` has no file to post: a second look with no file ends the cycle, a first look prompts the reviewer
 * once, and a fresh reviewer ended with no file starts one more (A11-459). `ref` is the head the reviewer was for, `repost` the record of attempts so far,
 * and `record` writes the record's next.
 */
async function noFileGivenUp(ctx: PoolContext, { cycle, ref, repost, record }: Readonly<{ cycle: VerdictCycle; ref: ReviewerRef; repost: Repost; record: (next: Repost) => void }>): Promise<string | null> {
  const { url } = cycle;
  // Nothing to post. The reviewer is prompted once, as a reviewer that has just started is. A second look with no file means the prompt failed or wrote none (a board restart took the pane, say): one FRESH reviewer
  // is started for the head (A11-459), and a fresh reviewer that also ends with no file ends the cycle.
  if (repost.fresh === true) return NO_VERDICT_FILE;
  if (repost.attempts > 0) { if (repost.reason !== NO_VERDICT_FILE) return NO_VERDICT_FILE; await startFreshReviewer(ctx, cycle, record); return null; }
  record({ attempts: 1, reason: NO_VERDICT_FILE });
  const prompted = await cycle.port.reprompt(ref, await cycle.brief());
  if ("refusal" in prompted) log(`${url}: ${prompted.refusal}`);
  return null;
}

/**
 * What the pool `ctx` does when a head's verdict `cycle` has a file `file` to repost through the verdict door: the count is kept until a review at the head
 * is on the pull request, and a final refusal keeps the refused verdict for the planner (A11-290). `ref` is the head the reviewer was for, `repost` the
 * record of attempts so far, and `record` writes the record's next.
 */
async function repostedGivenUp(ctx: PoolContext, { cycle, ref, file, repost, record }: Readonly<{ cycle: VerdictCycle; ref: ReviewerRef; file: string; repost: Repost; record: (next: Repost) => void }>): Promise<string | null> {
  const { url, state } = cycle;
  const head = state.head;
  const key = `${url}@${head}`;
  const answer = await cycle.port.repostVerdict(ref, file);
  // Counted until a review at this head is on the pull request: the next watch clears the count, and a repost is not made again meanwhile.
  if ("posted" in answer) { record({ attempts: repost.attempts + 1 }); log(`${url}: posted the verdict file ${file} for ${head.slice(0, 8)} through the verdict door`); return null; }
  const attempts = answer.final ? MAX_REPOST_ATTEMPTS : repost.attempts + 1;
  record({ attempts, reason: answer.refusal });
  if (attempts >= MAX_REPOST_ATTEMPTS) { const written = attempt(() => readFileSync(file, "utf8")); if (written.ok) keepRefusedAsk(ctx, key, written.value); }
  log(`${url}: the verdict at ${head.slice(0, 8)} is not posted (${answer.final ? "not retried" : `attempt ${attempts} of ${MAX_REPOST_ATTEMPTS}`}): ${answer.refusal}`);
  return attempts >= MAX_REPOST_ATTEMPTS ? answer.refusal : null;
}

/** Keeps on the look of the head `key`, in the pool `ctx`, the verdict `text` the door would not post, when it is a `needs a decision` (HEY-82), and when it was kept (HEY-146): the card reads it from there, and the next start's look drops both. */
export function keepRefusedAsk(ctx: PoolContext, key: string, text: string): void {
  const look = ctx.reviewerMemory.looks.get(key);
  if (look === undefined || look.asked === text || verdictOfText(text).verdict !== "needs-decision") return;
  ctx.reviewerMemory.looks.set(key, { ...look, asked: text, askedAt: ctx.now() });
  rememberReviewers(ctx);
}

/**
 * Starts the one fresh reviewer a head gets after its reviewer ended with no verdict file and its prompt came to nothing (A11-459). Recorded BEFORE the start, as every start is, so a stop in the middle never starts a second one;
 * a refusal of the start puts the mark back, so the next sweep tries again, and the cycle ends only once a fresh reviewer has itself ended with no file. Nothing is said while the new reviewer works. A start the pool finds it owes
 * nothing after all (A11-519) puts the mark back too, except for a review posted meanwhile, which has ended the head's record. A verdict file written since the prompt is what the prompt was for: the next sweep posts it, and no
 * fresh reviewer is started. `ctx` is the pool, `cycle` what the reviewer is for, and `record` writes the head's repost record.
 */
async function startFreshReviewer(ctx: PoolContext, cycle: VerdictCycle, record: (next: Repost) => void): Promise<void> {
  const { url, state } = cycle;
  const before = ctx.reviewerReposts.get(`${url}@${state.head}`) ?? { attempts: 1 };
  record({ ...before, fresh: true });
  const started = await cycle.startFresh({ counts: true, stillOwed: () => cycle.fileOf() === null });
  if (started.skipped === "posted") return;
  if (started.skipped !== undefined) record(before);
  else if (started.refusal === null) log(`${url}: the reviewer for ${state.head.slice(0, 8)} ended with no verdict file and its prompt did not bring one, so a fresh reviewer was started`);
  else record(before);
}

/** Forgets the refusals of every head of `url` but the one under `kept` (`url@head`): a new head is a new review, and a head whose review is posted keeps none (`kept` null). Returns whether any went. */
function forgetRefusalsExcept(ctx: PoolContext, url: string, kept: string | null): boolean {
  const { refusals } = ctx.reviewerMemory;
  const stale = [...refusals.keys()].filter((key) => key.startsWith(`${url}@`) && key !== kept);
  for (const key of stale) refusals.delete(key);
  return stale.length > 0;
}

/** Notes the first look that reads a head's checks settled green with no review on it, which the gap to its reviewer's start is counted from (A11-306). */
function noteGreen(ctx: PoolContext, key: string): void {
  if (!ctx.greenSeen.has(key)) ctx.greenSeen.set(key, ctx.now());
}

/** Forgets the green read of every head of `url` but the one under `kept` (`url@head`; none when null): a new head is read afresh, and a head whose checks went red again, or whose review is posted, is counted from its next green (A11-306). */
function forgetGreen(ctx: PoolContext, url: string, kept: string | null): void {
  for (const key of [...ctx.greenSeen.keys()]) if (key.startsWith(`${url}@`) && key !== kept) ctx.greenSeen.delete(key);
}

/** Whether a `reviewer` for `head` of `state`, the pull request at `url` in the pool `ctx`, would wait to fit the host: asked before its brief is made, which reads the tracker (HEY-207), since a head that waits is not about to be briefed. One herdr already lists takes nothing more. */
export async function waitsForRoom({ ctx, reviewer, url, state: { head } }: ReviewedHead): Promise<boolean> {
  return !await reviewer.live({ pr: url, head }) && reviewerWait(ctx, url, head) !== null;
}

/**
 * The takeover the board keeps for a head (A11-149): the one this start made, else the one an earlier sweep made on the same head. The sweeps that follow find
 * the reviewer running and start nothing, so the note is kept until the head changes.
 */
export function tookOverOf(started: StartAnswer | null, kept: PullRead | undefined, head: string): string | undefined {
  if (started?.tookOver) return started.tookOver;
  return kept?.head === head ? kept.tookOver : undefined;
}

/**
 * What the board keeps of a head's claim that could not be written (A11-172): this start's, else, while a reviewer runs that started without a claim, the reason the pool remembers for it (so a restart, and a start
 * `ticket:review` made, are said too). A refused start is tried again on the next sweep, so it is not kept.
 */
export function unclaimedNoteOf(started: StartAnswer | null, rememberedWhileReviewing: string | undefined): PullRead["unclaimed"] {
  if (started?.unclaimed !== undefined) return { reason: started.unclaimed, started: started.refusal === null };
  return started === null && rememberedWhileReviewing !== undefined ? { reason: rememberedWhileReviewing, started: true } : undefined;
}

/**
 * The review of `reviews` at `head` that an answer may summon a re-review of, `answered`, and the reviewer's `block` among them: the one at the head of `state`, or the earlier commit's that the head's `look` says its verdict was refused over (HEY-250). With no block,
 * the head's `needs a decision` is the one. PURE.
 */
export function reviewToAnswer(look: Look | undefined, { reviews, head }: ReviewState): Readonly<{ block: Review | null; answered: Review | null }> {
  const block = standingBlock(reviews, head) ?? (look?.refusedOver === undefined ? null : earlierBlock(reviews, head));
  return { block, answered: block ?? decisionVerdict(reviews, head) };
}

/**
 * What the person's session answered to an ask of a run after `since` (HEY-100), as replies a re-review quotes: any ticket of its batch may name the ask. An answers file that cannot be read counts as no answer, and is said once.
 *
 * @param ctx the pool
 * @param held the run that holds the pull request
 * @param since the time the answers must be newer than
 */
export function sessionAnswersSince(ctx: PoolContext, held: Entry, since: number): ReviewerReply[] {
  const file = sessionAnswersPath(ctx.settings.stateDir);
  const batch = held.batch === undefined ? [held] : ctx.store.get().entries.filter((entry) => entry.batch === held.batch);
  const read = attempt(() => answersSince(loadAnswers(file), batch.map((entry) => entry.ticket.key), since));
  if (read.ok) return read.value.map(({ ask, result }) => ({ author: SESSION_AUTHOR, url: "", text: `Asked: ${ask.slice(0, MAX_ASK_QUOTED)}\nAnswered: ${result}`.slice(0, MAX_RESULT_CHARS) }));
  sayOnce(ctx, `${file}#unread`, `${file} cannot be read (${messageOf(read.error)}), so no answer of the session is counted for a re-review`);
  return [];
}

/** Routes the run that holds a block it has no round left to answer to the cap round's deciding agent (A11-495), or hands it to a person (once) when the board does not watch it, instead of starting the reviewer (A11-235). */
export function unreviewedAtCap(ctx: PoolContext, held: Entry, answered: string): void {
  if (held.handedBack !== undefined) return;
  log(`${held.ticket.key}: ${answered}; it has no round left`);
  update(ctx, (queue) => rereviewAtCap(queue, held.ticket.key, answered, ctx.now()));
}

/**
 * Whether the head's block may be looked at again now: the checks have settled (or are red only for approval coverage, which the block's own review leaves red until the refusal is rerun, A11-549), no reviewer is live for the head, and it was not re-reviewed before looks were kept (such a head has no look to compare with, and
 * A11-156's one re-review by reply is spent).
 */
export async function rereviewable(ctx: PoolContext, reviewer: ReviewerPort, url: string, state: ReviewState, look: Look | undefined): Promise<boolean> {
  const spent = look === undefined && ctx.reviewerRereviewed.has(`${url}@${state.head}`);
  return !spent && (state.settled || await onlyApprovalRed(ctx, state)) && !await reviewer.live({ pr: url, head: state.head });
}

/**
 * The lines of the plan's decisions that changed since `look` (A11-290): for a pull request a run holds, the decisions its plan records now, against the decisions the head's last start was briefed with. A planner that amends a decision of a stand-off changes them, and the
 * reviewer re-reviews bound by the amendment. Empty when no run holds the pull request, the look does not know the plan's decisions (one written before they were kept, or taken when the plan could not be read or had none), or the plan cannot be read now.
 */
export function planChangeSince(ctx: PoolContext, look: Look | undefined, held: Entry | undefined): ReviewBodyLine[] {
  const before = look?.plan;
  if (before === undefined || held === undefined || !knowsPlan(before)) return [];
  const now = planDecisions(ctx, held.ticket.key);
  // A plan that cannot be read now, or records no decision now, is not a plan that was amended: a transient read failure must not summon the reviewer for a block nobody answered.
  return now === null || isPlanUnreadable(now) ? [] : changedLines(before, now);
}

/** Whether a look's plan decisions are known: it recorded some, and they were read (a look taken when the plan had none, or could not be read, has nothing to compare). */
const knowsPlan = (recorded: string): boolean => recorded !== "" && !isPlanUnreadable(recorded);

/**
 * The lines of the ticket's decisions that changed since `look` (A11-250): for a pull request a run holds, the decisions its ticket states now, against the decisions the head's last start was briefed with. Empty when no run holds the pull request
 * (no ticket is known), or the look is older than decisions were kept and so does not know them: such a head is re-reviewed by a reply or the body only. The deciding agent's decision to uphold the review is no change the reviewer is asked about: the worker answers the review (A11-553).
 */
export function decisionsChangeSince(look: Look | undefined, held: Entry | undefined): ReviewBodyLine[] {
  if (look?.decisions === undefined || held === undefined) return [];
  return changedLines(look.decisions, decisionsOf(held.ticket.description) ?? "").filter(({ text }) => !asksNothingOfReviewer(text));
}

/**
 * The lines of the pull request body that changed since `look`, as the reviewer is told them (A11-235): the old lines that are gone and the new ones, in reading order, with the lines that are blank left out, so a
 * change of spacing is no answer. Empty when the head has no look (the body it was started with is not known), or the body reads as it did.
 */
export function bodyChangeSince(look: Look | undefined, state: ReviewState): ReviewBodyLine[] {
  return look === undefined ? [] : changedLines(look.body, bodyOf(state));
}

/** The lines that differ between the text `before` and the text `after`, trimmed, with the blank lines left out. */
const changedLines = (before: string, after: string): ReviewBodyLine[] =>
  diffLines(before.trim(), after.trim()).flatMap(({ kind, text }): ReviewBodyLine[] => (kind === "same" || text.trim() === "" ? [] : [{ kind, text }]));

/**
 * The dialog the head's reviewer is stopped on and the port could not answer (A11-221, contract 1.6): its first line, and whether a fresh reviewer may be tried for it (A11-496: not for Codex's trust dialog, nor for the
 * last look's finding kept by a look that could not be made), or null while the reviewer shows none (a reviewer of 1.5, which has no `unblock`, never does). A dialog the port answered is logged. One it left is logged
 * once per dialog, with its text (contract 2.1), and kept on the pull request's read until a look finds none.
 */
export async function stoppedDialog(ctx: PoolContext, reviewer: ReviewerPort, url: string, ref: ReviewerRef): Promise<StuckDialog | null> {
  const before = ctx.pullReads.get(url);
  // A look that could not be made says nothing of a dialog, so the last look's finding at this head stands.
  const unread = (why: string): StuckDialog | null => {
    sayOnce(ctx, `${url}@${ref.head}#dialog-unread`, `${url}: the reviewer's dialog could not be looked at (${why}); the last look stands until one can`);
    return before?.head === ref.head && before.dialog !== undefined ? { first: before.dialog, restart: false } : null;
  };
  let seen: ReviewerDialog | null | undefined;
  try {
    seen = await reviewer.unblock?.(ref);
  } catch (err) {
    return unread(messageOf(err));
  }
  if (seen === null || seen === undefined) return null;
  if ("unread" in seen) return unread(seen.unread);
  if ("answered" in seen) {
    log(`${url}: answered the reviewer's dialog at ${ref.head.slice(0, 8)}: "${seen.answered}"`);
    return null;
  }
  sayOnce(ctx, `${url}@${ref.head}#dialog:${seen.stuck}`, `${url}: the reviewer stopped on a dialog it cannot answer: "${seen.stuck}"; its text: ${redactForLog(seen.text ?? seen.stuck)}`);
  return { first: seen.stuck, restart: seen.trust !== true };
}

/** Logs `line` once per `key`: the pool looks at the same pull request on every sweep. */
export function sayOnce(ctx: PoolContext, key: string, line: string): void {
  if (ctx.refusedHeads.has(key)) return;
  ctx.refusedHeads.add(key);
  log(line);
}

/**
 * The state a look is made on: the one its caller read, else a read of the pull request. A reviewer that ended with no review on the pull request is about to have its verdict file posted again, so a state that shows no review is read afresh first (A11-356):
 * the code host may answer from a read made a few seconds ago, before the reviewer posted, and a verdict must not be posted twice.
 */
export async function readForLook(ctx: PoolContext, reviewer: ReviewerPort, url: string, given: ReviewState | undefined): Promise<ReviewState | null> {
  const state = given ?? await ctx.codeHost.readReviewState(url);
  if (state === null || !await endedWithoutReview(ctx, reviewer, url, state)) return state;
  return (await ctx.codeHost.readReviewState(url, { fresh: true })) ?? state;
}

/** Whether a reviewer was started for the head of `state`, has stopped working, and `state` shows no review on the head. */
const endedWithoutReview = async (ctx: PoolContext, reviewer: ReviewerPort, url: string, state: ReviewState): Promise<boolean> =>
  ctx.reviewerStarted.has(`${url}@${state.head}`) && await reviewer.settled({ pr: url, head: state.head }) !== "working" && !reviewPostedAt(state.reviews, state.head);

/** Forgets what the pool `ctx` showed for pull requests no longer on the list `listed`: their reads, review waits, closed refusals and green sightings. */
export function forgetUnlistedReads(ctx: PoolContext, listed: Set<string>): void {
  const { pullReads } = ctx;
  for (const url of [...pullReads.keys()]) if (!listed.has(url)) pullReads.delete(url);
  forgetReviewWaits(ctx, listed);
  forgetClosedRefusals(ctx, listed);
  for (const key of [...ctx.greenSeen.keys()]) if (!listed.has(splitHeadKey(key).url)) ctx.greenSeen.delete(key);
}

/** Forgets in `fit` the waits of the reviewers of pull requests that are no longer `open` (HEY-143), which are looked at no more. */
function forgetReviewWaits({ fit }: PoolContext, open: ReadonlySet<string>): void {
  const wanted = new Set([...open].map(reviewLabel));
  for (const label of [...fit.waits.keys()]) if (label.startsWith(reviewLabel("")) && !wanted.has(label)) fit.waits.delete(label);
}

/** Forgets the refusals of pull requests that are no longer open (A11-241), so a merged or closed pull request does not keep a run at Needs you, or `atomaut doctor` failing. */
function forgetClosedRefusals(ctx: PoolContext, open: ReadonlySet<string>): void {
  const { refusals } = ctx.reviewerMemory;
  const gone = [...refusals.keys()].filter((key) => !open.has(splitHeadKey(key).url));
  if (gone.length === 0) return;
  const closed = new Set(gone.map((key) => splitHeadKey(key).url));
  for (const key of gone) refusals.delete(key);
  rememberReviewers(ctx);
  for (const url of closed) showStartRefusals(ctx, url);
}

/** Puts what herdr's refusals say of the run that holds `url` on its card, or takes it off once none is refused twice. A pull request no run holds has no card: `atomaut doctor` is where it is read. Writes the queue only when the card changes. */
export function showStartRefusals(ctx: PoolContext, url: string): void {
  const held = heldBy(ctx, url);
  if (held === undefined) return;
  const next = recordReviewerRefusal(ctx.store.get(), held.ticket.key, refusalNoteOf(ctx, held), ctx.now());
  if (next !== ctx.store.get()) ctx.store.set(next);
}

/**
 * What herdr's refusals say of a run (A11-241): each of its pull requests whose reviewer herdr has refused to start {@link REFUSED_TWICE} times for the same reason, as `<pull request>: <herdr's reason>`, joined; null while none is.
 * A refusal that is not herdr's (a claim another instance holds, checks not green) is never counted, so it never reaches here.
 */
function refusalNoteOf(ctx: PoolContext, entry: Entry): string | null {
  const lines = pullsOf(entry).flatMap(({ url }) => [...ctx.reviewerMemory.refusals]
    .filter(([key, { count }]) => key.startsWith(`${url}@`) && count >= REFUSED_TWICE).map(([, { reason }]) => `${pullLabel(url)}: ${reason}`));
  return lines.length > 0 ? lines.join("; ") : null;
}
