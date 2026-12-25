/**
 * The verdict a reviewer ended without posting: the attempts to post it again, the retry the pool schedules for it (A11-485), and the review the reviewer said it can give no verdict on (HEY-275).
 */
import { isHeld, isReviewerBlock, keepingHold } from "../paperwork/holds.ts";
import { readFileSync } from "node:fs";
import { answerableReview, earlierBlock, reviewPostedAt, splitHeadKey, standingBlock, startOfLook } from "../reviewer-port/reviewer-port.ts";
import type { Blocked, Look, Repost, ReviewerPort, ReviewState } from "../reviewer-port/reviewer-port.ts";
import { log } from "../pool/pool-state.ts";
import { mayRereviewDecision } from "../queue/queue-rereview.ts";
import { redactForLog } from "../pane-screen/pane-redact.ts";
import { heldBy, refusedNotConvincedSince } from "../pool/standoff/pool-standoff.ts";
import { fileWrittenSince, unpostedRereviewOf } from "./pool-rereview-unposted.ts";
import { reviewVerdict as verdictOfText } from "../../review/review-verdict.ts";
import type { ReviewBlock, ReviewBrief, ReviewerRef } from "../../plugins/contracts/reviewer.types.ts";
import { attempt } from "../../lib/attempt.ts";
import { withoutKeys } from "../../lib/without-keys.ts";
import { blockedFrom, blockedLine, couldNotRun } from "../review-blocks/block.ts";
import type { StartAnswer, ReviewedHead, AnsweredBy, Answers } from "./reviewer-start-attempts.ts";
import { rememberReviewers, decisionsChangeSince, startAgain, briefOf, startOnLookingAgain } from "./reviewer-start-attempts.ts";
import { forgetAttempts, isAnswered, keptAskSince, sessionAnswersSince, sayOnce, personAnsweredSince, editedSince, repliesToQuote, startRereview, startBriefedRereview, bodyChangeSince } from "./rereview-starts.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import type { UnpostedRereview } from "./pool-rereview-unposted.types.ts";

/**
 * The attempts the pool makes to post a reviewer's verdict that is not on its pull request, per head (A11-83): a re-post of the verdict file, or the
 * one prompt to a reviewer that ended without a file. Past them the failure is said on the run, and nothing is posted again: a review cannot be taken back.
 */
export const MAX_REPOST_ATTEMPTS = 3;

/** What a run says when its reviewer ended without writing a verdict file for its head (A11-83). */
const NO_VERDICT_FILE = "the reviewer ended without writing a verdict file";

/** What a run says of a head the pool gave up on with no reason recorded. */
const NOT_ON_PULL = "the verdict is not on the pull request";

/**
 * How long after the pool gives up on a head's verdict it starts the cycle again with a fresh reviewer (A11-485): the arm bot's re-ask interval, and well inside the thirty minutes after which an unmoved wait
 * fires `unrouted-human-wait`. A missing review is no item of the escalation list, so no person is waited on for it: the pool retries for as long as the head is the pull request's and the pull request is open.
 */
export const VERDICT_RETRY_MS = 15 * 60_000;

/**
 * The line a run says for a head whose verdict is not posted, with the time the pool next starts a fresh reviewer for it (UTC), when one is scheduled. PURE.
 * @param reason why the verdict is not posted
 * @param retryAt when the pool next starts a fresh reviewer, in milliseconds, when one is scheduled
 */
const unpostedLine = (reason: string, retryAt?: number): string =>
  `verdict not posted: ${reason}${retryAt === undefined ? "" : `; the pool starts a fresh reviewer for it at ${new Date(retryAt).toISOString().slice(11, 16)} UTC`}`;

/**
 * What a cycle of attempts at a head's verdict is after: a first review's, or a re-review's, whose head already carries the review it answers (HEY-145). `posted` says whether that verdict is among the reviews, `fileOf` is the verdict file
 * that may be posted for it, `brief` is what a prompt says, `startFresh` starts a new reviewer for it, looking again first, and `handedOver` says another path owns the head now. `since` marks a re-review's repost record as its own.
 */
type VerdictCycle = Readonly<{
  port: ReviewerPort; url: string; state: ReviewState; since?: number;
  posted: (reviews: ReviewState["reviews"]) => boolean; fileOf: () => string | null; brief: () => Promise<ReviewBrief>; handedOver: () => boolean;
  startFresh: (how: FreshStart) => Promise<StartAnswer>;
}>;

/** What a cycle asks of a fresh start: whether herdr's refusal of it `counts`, and a last look of its own (`stillOwed`). */
type FreshStart = Readonly<{ counts: boolean; stillOwed?: () => boolean }>;

/**
 * The verdict line a look of the head of `on` leaves unposted: the re-review's own verdict when `posted` says a review stands at the head (HEY-145), and the
 * first review's, started but not yet seen to, when none is and no person's answer is waited on (HEY-82).
 */
export async function unpostedOf(on: ReviewedHead, { posted }: Readonly<{ posted: boolean }>): Promise<string | null> {
  const { ctx, url, state } = on;
  if (posted) return rereviewUnpostedLine(on);
  const key = `${url}@${state.head}`;
  if (!ctx.reviewerStarted.has(key) || awaitsAnswer(ctx, url, key)) return null;
  if (!await isRefusedOverEarlier(on)) return unpostedVerdict(ctx, firstReviewCycle(on));
  forgetAttempts(ctx, key);
  return null;
}

/**
 * Whether the verdict of the head of `state`, the pull request at `url`, is refused over the block of `reviewer` at an earlier commit (HEY-250), recorded already (`refusedOver`) or still only in the door's copy of a reviewer that has ended, in the
 * pool `ctx`. Posting it again, or starting another reviewer, would be refused the same way. A block that is dismissed ends it. No attempt can post it, so the caller keeps none, one an older board scheduled included.
 */
export async function isRefusedOverEarlier({ ctx, reviewer, url, state }: ReviewedHead): Promise<boolean> {
  const look = ctx.reviewerMemory.looks.get(`${url}@${state.head}`);
  if (look === undefined || earlierBlock(state.reviews, state.head) === null) return false;
  if (look.refusedOver !== undefined) return true;
  const ref = { pr: url, head: state.head };
  return await reviewer.settled(ref) !== "working" && refusedNotConvincedSince(reviewer, ref, look.at);
}

/** Whether the head `key` of `url`, in the pool `ctx`, waits on a person's answer to a verdict the door would not post (HEY-82): posting it again, or starting another reviewer, would only ask the same until the ticket's Decisions change or the session answers the ask (HEY-146). */
export function awaitsAnswer(ctx: PoolContext, url: string, key: string): boolean {
  const look = ctx.reviewerMemory.looks.get(key);
  return look?.asked !== undefined && !isAnswered(keptAskAnswer(ctx, url, look));
}

/**
 * What a person has answered the verdict the door would not post, kept on `look` (HEY-146), the same two ways as a posted one: a change to the ticket's Decisions since the look, and an answer of the run's batch from its session, newer than the ask (`keptAskSince`).
 * Nothing for a look with no kept ask, and the answers file is not read for one. `url` is the pull request, in the pool `ctx`.
 */
export function keptAskAnswer(ctx: PoolContext, url: string, look: Look | undefined): Pick<AnsweredBy, "decided" | "session"> {
  const since = keptAskSince(look);
  if (since === undefined) return { decided: [], session: [] };
  const held = heldBy(ctx, url);
  return { decided: decisionsChangeSince(look, held), session: held === undefined ? [] : sessionAnswersSince(ctx, held, since) };
}

/**
 * The cycle of the first review of the head of `on`: any review posted at the head is its verdict. A head whose newest reviewer was briefed with what had answered a review, and has none posted at it (a re-review after a rebase, HEY-250), keeps that
 * brief in its prompt and its fresh start, and an older verdict file, the refused one among them, is not posted for it.
 */
function firstReviewCycle(on: ReviewedHead): VerdictCycle {
  const { ctx, reviewer: port, url, state } = on;
  const [key, ref] = [`${url}@${state.head}`, { pr: url, head: state.head }];
  const { rereview, at = 0 } = ctx.reviewerMemory.looks.get(key) ?? {};
  return {
    port, url, state, handedOver: () => false,
    posted: (reviews) => reviewPostedAt(reviews, state.head),
    fileOf: () => (rereview === undefined ? port.verdictFileOf(ref) : fileWrittenSince(port, ref, at)),
    brief: () => promptAgain(on, rereview),
    startFresh: (how) => startAgain({ ctx, port, url, state, ...how, answers: answersToKeptAsk(ctx, url, key), rereview }),
  };
}

/** What a retry of the first review of the head `key` of `url`, in the pool `ctx`, tells its fresh reviewer: what answered the ask the door refused for that head, as an answer to a block, or undefined when nothing has (HEY-146). */
function answersToKeptAsk(ctx: PoolContext, url: string, key: string): Answers | undefined {
  const answer = keptAskAnswer(ctx, url, ctx.reviewerMemory.looks.get(key));
  return isAnswered(answer) ? { ...answer, changed: [], amended: [], replies: [], askedDecision: false } : undefined;
}

/**
 * The verdict of the head of `on`, which has a review posted (HEY-145): the line about a re-review whose own verdict is not posted, or null. A repost record that is not that re-review's (the first review's, an earlier re-review's, or one of a
 * re-review that is owed nothing now) is over, and is dropped.
 */
async function rereviewUnpostedLine(on: ReviewedHead): Promise<string | null> {
  const { ctx, url, state } = on;
  const key = `${url}@${state.head}`;
  const cycle = rereviewCycle(on);
  const repost = ctx.reviewerReposts.get(key);
  if (!isHeld(repost) && isAnotherCycles(repost, cycle) && ctx.reviewerReposts.delete(key)) rememberReviewers(ctx);
  return cycle === null || awaitsAnswer(ctx, url, key) ? null : unpostedVerdict(ctx, cycle);
}

/** Whether the record `repost` belongs to a cycle other than `cycle`, or to one that is over (`cycle` null). PURE. */
const isAnotherCycles = (repost: Repost | undefined, cycle: VerdictCycle | null): boolean => cycle === null || repost?.since !== cycle.since;

/** The cycle of the re-review of the head of `on` that has posted no verdict (HEY-145), or null when the head is owed none. Its fresh start is a re-review again, briefed with what summoned the first one, and is none of the run's rounds. */
function rereviewCycle(on: ReviewedHead): VerdictCycle | null {
  const owed = unpostedRereviewOf(on);
  if (owed === null) return null;
  const { reviewer: port, url, state } = on;
  return {
    port, url, state, ...owed,
    brief: () => promptAgain(on, owed.answered),
    startFresh: (how) => startFreshRereview(on, owed, how),
  };
}

/**
 * What the re-reviewer of the head of `on` is prompted with: the ticket's brief, and what its start was told had `answered` the review.
 * @param on the reviewed head, in the pool
 * @param on.ctx the pool
 * @param on.url the pull request's address
 * @param on.state the pull request's review state at the head
 * @param answered what the start was told had answered the review, when something did
 */
async function promptAgain({ ctx, url, state }: ReviewedHead, answered: ReviewBrief["rereview"]): Promise<ReviewBrief> {
  return { ...(await briefOf(ctx, url, state)), ...(answered === undefined ? {} : { rereview: answered }) };
}

/** What a fresh re-review answers while the run's worker is working: it waits (A11-274), so the reviewer never reads a description the worker is still editing. */
const WORKER_AT_WORK: StartAnswer = { refusal: null, tookOver: null, skipped: "working" };

/** Starts the fresh re-review of the head of `on` that stands in for `owed`, unless it is to wait; `how` is what the cycle asks of the start. */
async function startFreshRereview(on: ReviewedHead, owed: UnpostedRereview, how: FreshStart): Promise<StartAnswer> {
  const { ctx, reviewer, url, state } = on;
  const held = heldBy(ctx, url);
  const started = held !== undefined && !mayRereviewDecision(held) ? WORKER_AT_WORK
    : await startOnLookingAgain(on, { posted: owed.posted, stillOwed: how.stillOwed }, () => rereviewInPlace({ ...on, fresh: { counts: how.counts } }, owed.answered));
  if (leavesPaneIdle(started)) await closeEndedReviewer(reviewer, { pr: url, head: state.head });
  return started;
}

/** The re-review of the head of `on` again: with what had `answered` the review when the look kept it, else as one asked for by hand. */
const rereviewInPlace = (on: ReviewedHead, answered: ReviewBrief["rereview"]): Promise<StartAnswer> => (answered === undefined ? rereviewOnAsk(on) : rereviewAgain(on, answered));

/**
 * Whether the answer of a fresh start leaves the ended reviewer's pane with nothing more asked of it: it would hold the host's room, and keep a re-review of a new answer from starting. PURE.
 * @param given the answer of the fresh start
 * @param given.refusal why the start was refused, null when it was not
 * @param given.skipped why no reviewer was started, when none was
 */
const leavesPaneIdle = ({ refusal, skipped }: StartAnswer): boolean => refusal !== null || skipped === "working" || skipped === "fit" || skipped === "paperwork";

/** Closes through `port` the reviewer for `ref` that has ended; one still working is left as it is, and a refusal is said. */
export async function closeEndedReviewer(port: ReviewerPort, ref: ReviewerRef): Promise<void> {
  const answer = await port.close(ref);
  if ("refusal" in answer) log(answer.refusal);
}

/** What a repost record carries to say whose it is (HEY-145), from the `since` of its cycle: nothing for a first review's. PURE. */
const ownerOf = ({ since }: VerdictCycle): Pick<Repost, "since"> => (since === undefined ? {} : { since });

/**
 * A reviewer that ended without a review at its head on its pull request (A11-83): the verdict file it wrote is posted again through the door, and a
 * reviewer that ended with no file is prompted once. Every attempt is remembered per head (`reviewerReposts`), and `MAX_REPOST_ATTEMPTS` is the most
 * there are: past them, and when the door refuses a repost for good, the pool `ctx` gives up on this `cycle` and schedules a fresh one ({@link VERDICT_RETRY_MS}, A11-485), and the run says both. Returns that line, or null while there is
 * nothing to say: the reviewer is still working, or an attempt is still to come. Nothing is attempted while the reviewer is working.
 */
async function unpostedVerdict(ctx: PoolContext, cycle: VerdictCycle): Promise<string | null> {
  const { url, state: { head } } = cycle;
  const line = isReviewerBlock(ctx.reviewerReposts.get(`${url}@${head}`)) ? null : await owedVerdict(ctx, cycle);
  const blocked = ctx.reviewerReposts.get(`${url}@${head}`)?.blocked;
  return blocked === undefined ? line : blockedVerdict(cycle, blocked);
}

/** The line {@link unpostedVerdict} says of a head of the pool `ctx` whose reviewer had not said, before this look, that it can give no verdict: what `cycle` still owes it, or null. */
async function owedVerdict(ctx: PoolContext, cycle: VerdictCycle): Promise<string | null> {
  const { url, state } = cycle;
  const key = `${url}@${state.head}`;
  const repost = ctx.reviewerReposts.get(key);
  if (repost?.retryAt !== undefined) return retryVerdict(ctx, cycle, { reason: repost.reason ?? NOT_ON_PULL, retryAt: repost.retryAt });
  const reason = await verdictGivenUp(ctx, cycle);
  if (reason === null || awaitsAnswer(ctx, url, key) || cycle.handedOver()) return null;
  const personAnswered = ctx.reviewerMemory.looks.get(key)?.asked !== undefined;
  return scheduleRetry(ctx, { url, key, reason, wait: personAnswered ? 0 : VERDICT_RETRY_MS });
}

/** The line a run says of the head of `cycle`, whose reviewer is `blocked` (HEY-275). The reviewer has said all it will, so its pane is closed, on a later look if this one cannot; its checkout stays until a restart or the pull request's end. */
async function blockedVerdict(cycle: VerdictCycle, blocked: Blocked): Promise<string> {
  const ref = { pr: cycle.url, head: cycle.state.head };
  if (await cycle.port.live(ref)) await closeEndedReviewer(cycle.port, ref);
  return blockedLine(blocked);
}

/**
 * Records when the pool next starts a fresh reviewer for a head it gave up on, with the reason it gave up, and answers the line the run says (A11-485). On disk, so a restart keeps it. A head whose question a person has now answered (HEY-82) is owed it at once, with no `wait`.
 * @param ctx the pool
 * @param given the head's pull request, its `url@head` key, why the pool gave up, and how long before the retry
 * @param given.url the pull request's address
 * @param given.key the `url@head` of the head given up on
 * @param given.reason why the pool gave up on the verdict
 * @param given.wait milliseconds until the fresh reviewer, by default the verdict retry time
 */
function scheduleRetry(ctx: PoolContext, { url, key, reason, wait = VERDICT_RETRY_MS }: Readonly<{ url: string; key: string; reason: string; wait?: number }>): string {
  const retryAt = ctx.now() + wait;
  ctx.reviewerReposts.set(key, { ...(ctx.reviewerReposts.get(key) ?? { attempts: MAX_REPOST_ATTEMPTS }), reason, retryAt });
  rememberReviewers(ctx);
  log(`${url}: the verdict at ${splitHeadKey(key).head.slice(0, 8)} is not posted (${reason}), so a fresh reviewer is started for it at ${new Date(retryAt).toISOString()}`);
  return unpostedLine(reason, retryAt);
}

/**
 * A head the pool `ctx` gave up on in `cycle` (A11-485): before its retry time the line says when it is; from then, while the pull request is open, the cycle starts again with a fresh reviewer, its attempts counted from none, so it has its own prompt and its own
 * reposts. Recorded BEFORE the start, as every start is. A refused start is scheduled again, and is not counted as herdr's refusal of the head (`counts: false`): two refused retries must not hand the head to a person.
 * A pull request GitHub shows merged or closed owes no verdict, and nothing is said; its memory is forgotten when it is retired. While the reviewer still works, or the pull request cannot be read, the line and its retry time stay,
 * so a retry that stays overdue is still seen by the `unrouted-human-wait` signal. A retry the pool finds it owes nothing after all, looking again right before the start (A11-519), starts nothing: a review posted meanwhile ends
 * the head's record, and anything else keeps the retry as it stood, looked at again on the next sweep. The verdict file the head has does not stop it: that file was given up on, and the fresh reviewer writes its own.
 * @param ctx the pool
 * @param cycle the cycle of attempts at the head's verdict
 * @param given the reason the pool gave up, and when the fresh reviewer is due
 * @param given.reason why the pool gave up on the verdict
 * @param given.retryAt when the fresh reviewer is due, in milliseconds
 */
async function retryVerdict(ctx: PoolContext, cycle: VerdictCycle, { reason, retryAt }: Readonly<{ reason: string; retryAt: number }>): Promise<string | null> {
  const { port, url, state } = cycle;
  if (ctx.now() < retryAt) return unpostedLine(reason, retryAt);
  if (await port.settled({ pr: url, head: state.head }) === "working") return unpostedLine(reason, retryAt);
  const pull = await ctx.codeHost.readPullState(url);
  if (pull === null) return unpostedLine(reason, retryAt);
  if (pull !== "OPEN") return null;
  return startRetryOf(ctx, cycle, { reason, retryAt });
}

async function startRetryOf(ctx: PoolContext, cycle: VerdictCycle, { reason, retryAt }: Readonly<{ reason: string; retryAt: number }>): Promise<string | null> {
  const { url, state } = cycle;
  const key = `${url}@${state.head}`;
  const before = ctx.reviewerReposts.get(key);
  ctx.reviewerReposts.set(key, keepingHold(before, { attempts: 0, ...ownerOf(cycle) }));
  const started = await cycle.startFresh({ counts: false });
  if (started.skipped === "posted") return null;
  if (started.skipped !== undefined) return restoreRetry({ ctx, key, before, line: unpostedLine(reason, retryAt) });
  if (started.refusal !== null) return scheduleRetry(ctx, { url, key, reason: `a fresh reviewer could not be started: ${started.refusal}` });
  log(`${url}: the verdict at ${state.head.slice(0, 8)} was still not posted, so a fresh reviewer was started for it`);
  return null;
}

function restoreRetry({ ctx, key, before, line }: Readonly<{ ctx: PoolContext; key: string; before: Repost | undefined; line: string }>): string {
  if (before !== undefined) ctx.reviewerReposts.set(key, keepingHold(ctx.reviewerReposts.get(key), before));
  return line;
}

/**
 * One `cycle` of attempts at a head's verdict (A11-83, A11-459): the reason the pool `ctx` gives up on it, or null while an attempt is still to come or the reviewer is working. Its review may have been posted since the sweep read the pull request, the code host sharing one read among a sweep's readers, so the pull request is read afresh first.
 */
async function verdictGivenUp(ctx: PoolContext, cycle: VerdictCycle): Promise<string | null> {
  const { port, url, state } = cycle;
  const ref = { pr: url, head: state.head };
  const repost = ctx.reviewerReposts.get(`${url}@${state.head}`) ?? { attempts: 0 };
  if (repost.attempts >= MAX_REPOST_ATTEMPTS) return repost.reason ?? NOT_ON_PULL;
  if (await port.settled(ref) === "working" || cycle.handedOver()) return null;
  if (await postedOnFreshRead(ctx, cycle)) return null;
  const file = cycle.fileOf();
  if (blockKept(ctx, cycle)) return null;
  if (file === null) return noFileGivenUp(ctx, { cycle, ref, repost, record: repostRecorderOf(ctx, cycle) });
  return repostedGivenUp(ctx, { cycle, ref, file, repost, record: repostRecorderOf(ctx, cycle) });
}

function blockKept(ctx: PoolContext, cycle: VerdictCycle): boolean {
  const on = { ctx, reviewer: cycle.port, url: cycle.url, state: cycle.state };
  return !wroteVerdictSinceStart(on) && keepBlock(on, ownerOf(cycle));
}

async function postedOnFreshRead(ctx: PoolContext, cycle: VerdictCycle): Promise<boolean> {
  const { url, state } = cycle;
  const fresh = await ctx.codeHost.readReviewState(url, { fresh: true });
  return fresh !== null && fresh.head === state.head && cycle.posted(fresh.reviews);
}

function repostRecorderOf(ctx: PoolContext, cycle: VerdictCycle): (next: Repost) => void {
  return (next) => {
    ctx.reviewerReposts.set(`${cycle.url}@${cycle.state.head}`, { ...next, ...ownerOf(cycle) });
    rememberReviewers(ctx);
  };
}

/** Whether the newest reviewer of the head of `on` wrote a verdict file (HEY-275): one left in the reused checkout by the reviewer before it is not its word, so it does not hide why this one gave none. */
export function wroteVerdictSinceStart(on: ReviewedHead): boolean {
  const look = on.ctx.reviewerMemory.looks.get(`${on.url}@${on.state.head}`);
  return fileWrittenSince(on.reviewer, { pr: on.url, head: on.state.head }, look === undefined ? 0 : startOfLook(look)) !== null;
}

/** Keeps, in the pool, what the reviewer of the head of `on` wrote of why it can give no verdict (HEY-275), and answers whether it wrote any. `owner` says which cycle's record it is. */
export function keepBlock(on: ReviewedHead, owner: Pick<Repost, "since">): boolean {
  const { ctx, url, state: { head } } = on;
  const read = usableBlockOf(on);
  if (read === null) return false;
  const [key, blocked] = [`${url}@${head}`, blockedFrom(read)];
  ctx.reviewerReposts.set(key, { ...withoutKeys(ctx.reviewerReposts.get(key) ?? { attempts: 0 }, "retryAt"), ...owner, blocked });
  rememberReviewers(ctx);
  log(`${url}: the review of ${head.slice(0, 8)} is blocked (${blocked.fault}): ${couldNotRun(blocked)}; no other reviewer is started for it by itself`);
  return true;
}

/** What the newest reviewer of the head of `on` wrote of why it can give no verdict (HEY-275), or null. Words from before it started are an earlier one's; words the board cannot use are said once in the log, and count as none. */
function usableBlockOf(on: ReviewedHead): ReviewBlock | null {
  const { ctx, url, state: { head } } = on;
  const read = on.reviewer.blockedOf?.({ pr: url, head }) ?? null;
  if (read === null) return null;
  if ("unusable" in read) {
    sayOnce(ctx, `${url}@${head}#blocked-unusable`, `${url}: the reviewer for ${head.slice(0, 8)} left word that it could give no verdict, which cannot be used: ${redactForLog(read.unusable)}`);
    return null;
  }
  const look = ctx.reviewerMemory.looks.get(`${url}@${head}`);
  return look !== undefined && read.at < startOfLook(look) ? null : read;
}

/**
 * What the pool `ctx` does when a head's verdict `cycle` has no file to post: a second look with no file ends the cycle, a first look prompts the reviewer
 * once, and a fresh reviewer ended with no file starts one more (A11-459). `ref` is the head the reviewer was for, `repost` the record of attempts so far,
 * and `record` writes the record's next. A second look with no file means the prompt failed or wrote none, as when a board restart took the pane.
 */
async function noFileGivenUp(ctx: PoolContext, { cycle, ref, repost, record }: Readonly<{ cycle: VerdictCycle; ref: ReviewerRef; repost: Repost; record: (next: Repost) => void }>): Promise<string | null> {
  const { url } = cycle;
  if (repost.fresh === true) return NO_VERDICT_FILE;
  if (repost.attempts > 0) return afterPromptGivenUp(ctx, { cycle, repost, record });
  record({ attempts: 1, reason: NO_VERDICT_FILE });
  const prompted = await cycle.port.reprompt(ref, await cycle.brief());
  if ("refusal" in prompted) log(`${url}: ${prompted.refusal}`);
  return null;
}

async function afterPromptGivenUp(ctx: PoolContext, { cycle, repost, record }: Readonly<{ cycle: VerdictCycle; repost: Repost; record: (next: Repost) => void }>): Promise<string | null> {
  if (repost.reason !== NO_VERDICT_FILE) return NO_VERDICT_FILE;
  await startFreshReviewer(ctx, cycle, record);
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
  if ("posted" in answer) return postedFileSaid({ url, head, file, attempts: repost.attempts + 1, record });
  const attempts = answer.final ? MAX_REPOST_ATTEMPTS : repost.attempts + 1;
  record({ attempts, reason: answer.refusal });
  if (attempts >= MAX_REPOST_ATTEMPTS) keepRefusedFile(ctx, key, file);
  log(`${url}: the verdict at ${head.slice(0, 8)} is not posted (${answer.final ? "not retried" : `attempt ${attempts} of ${MAX_REPOST_ATTEMPTS}`}): ${answer.refusal}`);
  return attempts >= MAX_REPOST_ATTEMPTS ? answer.refusal : null;
}

function postedFileSaid({ url, head, file, attempts, record }: Readonly<{ url: string; head: string; file: string; attempts: number; record: (next: Repost) => void }>): null {
  record({ attempts });
  log(`${url}: posted the verdict file ${file} for ${head.slice(0, 8)} through the verdict door`);
  return null;
}

function keepRefusedFile(ctx: PoolContext, key: string, file: string): void {
  const written = attempt(() => readFileSync(file, "utf8"));
  if (written.ok) keepRefusedAsk(ctx, key, written.value);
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
  if (started.skipped !== undefined) record(keepingHold(ctx.reviewerReposts.get(`${url}@${state.head}`), before));
  else if (started.refusal === null) log(`${url}: the reviewer for ${state.head.slice(0, 8)} ended with no verdict file and its prompt did not bring one, so a fresh reviewer was started`);
  else record(before);
}

/**
 * The re-review of a head with a review to answer, started because a person asked for it by hand (HEY-100, a request for a decision) or because a restart took its re-reviewer's pane (HEY-141, a block too): it waits for nothing new, and counts
 * no round. It quotes what has answered the review since it was posted, and goes on without the replies when they cannot be read, since the reviewer reads the pull request itself. THROWS for a head with no review to answer.
 * It is told every changed line of the body (HEY-363): the sweep's selection of them would hand an asked-for re-review nothing while the run's round is queued.
 *
 * @param on the pool, its reviewer with none left on the pull request, and the pull request's address and state
 */
export async function rereviewOnAsk(on: ReviewedHead): Promise<StartAnswer> {
  const { ctx, url, state } = on;
  const { head } = state;
  const answered = answerableReview(state.reviews, head);
  if (answered === null) throw new Error(`${url} at ${head.slice(0, 8)} has no review to answer, so there is nothing to re-review`);
  const block = standingBlock(state.reviews, head);
  const look = ctx.reviewerMemory.looks.get(`${url}@${head}`);
  const held = heldBy(ctx, url);
  const answeredBy = { ...personAnsweredSince(on, held, { answered, look, block, sessionSince: answered.at }), ...editedSince(on, held, { answered, look }), changed: bodyChangeSince(look, state) };
  const replies = await repliesToQuote(on, answered.at) ?? [];
  return startRereview({ ...on, replaces: true }, { ...answeredBy, replies, askedDecision: block === null });
}

/**
 * The re-review a restart took (HEY-141), started again with what its brief was told had answered the review (`answered`, kept on the head's look).
 *
 * @param on the pool `ctx`, its `reviewer`, and the pull request's `url` and `state`
 * @param answered what had answered the review
 */
export async function rereviewAgain(on: ReviewedHead, answered: NonNullable<ReviewBrief["rereview"]>): Promise<StartAnswer> {
  const { ctx, url, state } = on;
  return startBriefedRereview({ ...on, replaces: true, standsIn: true }, { ...(await briefOf(ctx, url, state)), rereview: answered });
}
