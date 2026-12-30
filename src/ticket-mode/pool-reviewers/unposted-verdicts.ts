/**
 * The verdict a reviewer ended without posting: the line a look says of it, and the attempts to post it, or to replace a reviewer that wrote none.
 */
import { readFileSync } from "node:fs";

import { attempt } from "../../lib/attempt.ts";
import { isHeld, isReviewerBlock, keepingHold } from "../paperwork/holds.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { log } from "../pool/pool-state.ts";
import type { Repost } from "../reviewer-port/reviewer-memory-file.types.ts";
import { isReviewPostedAt } from "../reviewer-port/reviewer-port.ts";
import { forgetAttempts } from "./rereview-starts/rereview-start.ts";
import type { ReviewedHead } from "./reviewer-start-attempts.types.ts";
import { rememberReviewers } from "./reviewer-start-attempts/memory-file.ts";
import type { LastCheck, NoFileGivenUpRequest, PostedCheck, PostedFileRequest, RepostedGivenUpRequest, RepostRecorder, VerdictCycle } from "./unposted-verdicts.types.ts";
import { blockedVerdict, isBlockKept } from "./unposted-verdicts/blocked-review.ts";
import { isAwaitingAnswer, isRefusedOverEarlier, keepRefusedAsk } from "./unposted-verdicts/kept-ask.ts";
import { firstReviewCycle, isAnotherCycles, ownerOf, rereviewCycle, startedCycle } from "./unposted-verdicts/verdict-cycles.ts";
import { MAX_REPOST_ATTEMPTS, NO_VERDICT_FILE, NOT_ON_PULL, VERDICT_RETRY_MS } from "./unposted-verdicts/verdict-lines.ts";
import { retryVerdict, scheduleRetry } from "./unposted-verdicts/verdict-retry.ts";

/**
 * The verdict line a look of the head of `on` leaves unposted: the re-review's own verdict when `posted` says a review stands at the head (HEY-145), and the
 * first review's, started but not yet seen to, when none is and no person's answer is waited on (HEY-82).
 */
export async function unpostedOf(on: ReviewedHead, { posted }: PostedCheck): Promise<string | null> {
  const { ctx: context, url, state } = on;
  if (posted) return rereviewUnpostedLine(on);
  const key = `${url}@${state.head}`;
  if (!context.reviewerStarted.has(key) || isAwaitingAnswer(context, url, key)) return null;
  if (!await isRefusedOverEarlier(on)) return unpostedVerdict(context, firstReviewCycle(on));
  forgetAttempts(context, key);
  return null;
}

/**
 * THE FIRST ATTEMPT at the verdict of a reviewer whose turn is over (HEY-443), made without asking `settled`, whose minutes of confirmation decide when a reviewer is closed: a fresh start asks `lastCheck` instead (HEY-550). The cycle is the one {@link unpostedOf} would choose, by `on`'s state as
 * just read. The record is read again once the checkout was, since the sweep may have made this attempt meanwhile. A head with a record of its cycle, a hold, a kept question or a refusal over an earlier block is left to the feedback sweep, which owns everything after the first attempt.
 */
export async function attemptFirstPost(on: ReviewedHead, lastCheck: LastCheck): Promise<void> {
  const { ctx: context, url, state } = on;
  const key = `${url}@${state.head}`;
  const cycle = isReviewPostedAt(state.reviews, state.head) ? rereviewCycle(on) : await startedCycle(on);
  const repostNow = (): Repost => context.reviewerReposts.get(key) ?? { attempts: 0 };
  if (cycle === null || isAwaitingAnswer(context, url, key) || !await isStillOwedFirst(repostNow(), cycle)) return;
  const repost = repostNow();
  if (!isAlreadyTried(repost, cycle)) await attemptedVerdict(context, { ...cycle, startFresh: (how) => cycle.startFresh({ ...how, ...lastCheck }) }, repost);
}

/** Whether the first attempt of `cycle` is still to make: the verdict is not another's to post, and `repost` leaves this reviewer one. A posted verdict has no cycle. */
async function isStillOwedFirst(repost: Repost, cycle: VerdictCycle): Promise<boolean> {
  return !isAlreadyTried(repost, cycle) && !await cycle.handedOver();
}

/** Whether `repost` is a hold, a block or a scheduled retry, or records an attempt of this `cycle` on this reviewer: one of a replacement (`fresh`, or counted from none) has had none. PURE. */
function isAlreadyTried(repost: Repost, cycle: VerdictCycle): boolean {
  if (isHeld(repost) || repost.blocked !== undefined || repost.retryAt !== undefined) return true;
  return !isAnotherCycles(repost, cycle) && repost.attempts > 0 && repost.fresh !== true;
}

/**
 * The verdict of the head of `on`, which has a review posted (HEY-145): the line about a re-review whose own verdict is not posted, or null. A repost record that is not that re-review's (the first review's, an earlier re-review's, or one of a
 * re-review that is owed nothing now) is over, and is dropped.
 */
async function rereviewUnpostedLine(on: ReviewedHead): Promise<string | null> {
  const { ctx: context, url, state } = on;
  const key = `${url}@${state.head}`;
  const cycle = rereviewCycle(on);
  const repost = context.reviewerReposts.get(key);
  if (!isHeld(repost) && isAnotherCycles(repost, cycle) && context.reviewerReposts.delete(key)) rememberReviewers(context);
  return cycle === null || isAwaitingAnswer(context, url, key) ? null : unpostedVerdict(context, cycle);
}

/**
 * A reviewer that ended without a review at its head on its pull request (A11-83): the verdict file it wrote is posted again through the door, and one
 * that ended with no file is replaced by a fresh reviewer. Every attempt is remembered per head (`reviewerReposts`), and `MAX_REPOST_ATTEMPTS` is the most
 * there are: past them, and when the door refuses a repost for good, the pool `context` gives up on this `cycle` and schedules a fresh one ({@link VERDICT_RETRY_MS}, A11-485), and the run says both. Returns that line, or null while there is
 * nothing to say: the reviewer is still working, or an attempt is still to come. Nothing is attempted while the reviewer is working.
 */
async function unpostedVerdict(context: PoolContext, cycle: VerdictCycle): Promise<string | null> {
  const { url, state: { head } } = cycle;
  const line = isReviewerBlock(context.reviewerReposts.get(`${url}@${head}`)) ? null : await owedVerdict(context, cycle);
  const blocked = context.reviewerReposts.get(`${url}@${head}`)?.blocked;
  return blocked === undefined ? line : blockedVerdict(context, cycle, blocked);
}

/** The line {@link unpostedVerdict} says of a head of the pool `context` whose reviewer had not said, before this look, that it can give no verdict: what `cycle` still owes it, or null. */
async function owedVerdict(context: PoolContext, cycle: VerdictCycle): Promise<string | null> {
  const { url, state } = cycle;
  const key = `${url}@${state.head}`;
  const repost = context.reviewerReposts.get(key);
  if (repost?.retryAt !== undefined) return retryVerdict(context, cycle, { reason: repost.reason ?? NOT_ON_PULL, retryAt: repost.retryAt });
  const reason = await verdictGivenUp(context, cycle);
  if (reason === null || isAwaitingAnswer(context, url, key) || await cycle.handedOver()) return null;
  const isPersonAnswered = context.reviewerMemory.looks.get(key)?.asked !== undefined;
  return scheduleRetry(context, { url, key, reason, wait: isPersonAnswered ? 0 : VERDICT_RETRY_MS });
}

/**
 * One `cycle` of attempts at a head's verdict (A11-83, A11-459): the reason the pool `context` gives up on it, or null while an attempt is still to come or the reviewer is working. Its review may have been posted since the sweep read the pull request, the code host sharing one read among a sweep's readers, so the pull request is read afresh first.
 */
async function verdictGivenUp(context: PoolContext, cycle: VerdictCycle): Promise<string | null> {
  const { port, url, state } = cycle;
  const ref = { pr: url, head: state.head };
  const repost = context.reviewerReposts.get(`${url}@${state.head}`) ?? { attempts: 0 };
  if (repost.attempts >= MAX_REPOST_ATTEMPTS) return repost.reason ?? NOT_ON_PULL;
  if (await port.settled(ref) === "working" || await cycle.handedOver() || (await isPostedOnFreshRead(context, cycle))) return null;
  return attemptedVerdict(context, cycle, repost);
}

/** The next attempt of `cycle`, whose record so far is `repost`, for a reviewer known to have ended: the reason the pool `context` gives up, or null. A record written while the checkout was read is another look's attempt, so this one is not made. */
async function attemptedVerdict(context: PoolContext, cycle: VerdictCycle, repost: Repost): Promise<string | null> {
  const ref = { pr: cycle.url, head: cycle.state.head };
  const key = `${cycle.url}@${cycle.state.head}`;
  const before = context.reviewerReposts.get(key);
  const file = await cycle.fileOf();
  if (await isBlockKept(context, cycle) || context.reviewerReposts.get(key) !== before) return null;
  if (file === null) return noFileGivenUp(context, { cycle, repost, record: repostRecorderOf(context, cycle) });
  return repostedGivenUp(context, { cycle, ref, file, repost, record: repostRecorderOf(context, cycle) });
}

async function isPostedOnFreshRead(context: PoolContext, cycle: VerdictCycle): Promise<boolean> {
  const { url, state } = cycle;
  const fresh = await context.codeHost.readReviewState(url, { fresh: true });
  return fresh !== null && fresh.head === state.head && cycle.posted(fresh.reviews);
}

function repostRecorderOf(context: PoolContext, cycle: VerdictCycle): RepostRecorder {
  return (next) => {
    context.reviewerReposts.set(`${cycle.url}@${cycle.state.head}`, { ...next, ...ownerOf(cycle) });
    rememberReviewers(context);
  };
}

/**
 * What the pool `context` does when a head's verdict `cycle` has no file to post: the first reviewer to end so is replaced by a fresh one (HEY-550), and a fresh one that ends with no file ends the cycle (A11-459), for the scheduled retry.
 * `repost` is the record of attempts so far, and `record` writes the record's next. A record with attempts and another reason is a repost's, whose file has gone since, and ends the cycle too.
 */
async function noFileGivenUp(context: PoolContext, { cycle, repost, record }: NoFileGivenUpRequest): Promise<string | null> {
  const isFileGone = repost.attempts > 0 && repost.reason !== NO_VERDICT_FILE;
  if (isFileGone || repost.fresh === true) return NO_VERDICT_FILE;
  await startFreshReviewer(context, cycle, { repost, record });
  return null;
}

/**
 * What the pool `context` does when a head's verdict `cycle` has a file `file` to repost through the verdict door: the count is kept until a review at the head
 * is on the pull request, and a final refusal keeps the refused verdict for the planner (A11-290). `ref` is the head the reviewer was for, `repost` the
 * record of attempts so far, and `record` writes the record's next.
 */
async function repostedGivenUp(context: PoolContext, { cycle, ref, file, repost, record }: RepostedGivenUpRequest): Promise<string | null> {
  const { url, state } = cycle;
  const head = state.head;
  const key = `${url}@${head}`;
  const answer = await cycle.port.repostVerdict(ref, file);
  if ("posted" in answer) return postedFileSaid({ url, head, file, attempts: repost.attempts + 1, record });
  const attempts = answer.final ? MAX_REPOST_ATTEMPTS : repost.attempts + 1;
  record({ attempts, reason: answer.refusal });
  if (attempts >= MAX_REPOST_ATTEMPTS) keepRefusedFile(context, key, file);
  log(`${url}: the verdict at ${head.slice(0, 8)} is not posted (${answer.final ? "not retried" : `attempt ${attempts} of ${MAX_REPOST_ATTEMPTS}`}): ${answer.refusal}`);
  return attempts >= MAX_REPOST_ATTEMPTS ? answer.refusal : null;
}

function postedFileSaid({ url, head, file, attempts, record }: PostedFileRequest): null {
  record({ attempts });
  log(`${url}: posted the verdict file ${file} for ${head.slice(0, 8)} through the verdict door`);
  return null;
}

function keepRefusedFile(context: PoolContext, key: string, file: string): void {
  const written = attempt(() => readFileSync(file, "utf8"));
  if (written.ok) keepRefusedAsk(context, key, written.value);
}

/**
 * Starts the one fresh reviewer a head gets after its reviewer ended with no verdict file (A11-459, HEY-550). Recorded BEFORE the start, as every start is, so a stop in the middle never starts a second one;
 * a refusal of the start puts the earlier record back, so the next sweep tries again, and the cycle ends only once a fresh reviewer has itself ended with no file. Nothing is said while the new reviewer works. A start the pool finds it owes
 * nothing after all (A11-519) puts the record back too, except for a review posted meanwhile, which has ended the head's record. A verdict file written since this look began is posted by the next sweep, and no
 * fresh reviewer is started. `context` is the pool, `cycle` what the reviewer is for, `repost` the record so far, and `record` writes the head's repost record.
 */
async function startFreshReviewer(context: PoolContext, cycle: VerdictCycle, { repost, record }: Pick<NoFileGivenUpRequest, "record" | "repost">): Promise<void> {
  const { url, state } = cycle;
  record({ ...repost, attempts: Math.max(repost.attempts, 1), reason: NO_VERDICT_FILE, fresh: true });
  const started = await cycle.startFresh({ counts: true, stillOwed: async () => await cycle.fileOf() === null });
  if (started.skipped === "posted") return;
  if (started.skipped !== undefined) record(keepingHold(context.reviewerReposts.get(`${url}@${state.head}`), repost));
  else if (started.refusal === null) log(`${url}: the reviewer for ${state.head.slice(0, 8)} ended its turn with no verdict file, so a fresh reviewer was started`);
  else record(repost);
}
