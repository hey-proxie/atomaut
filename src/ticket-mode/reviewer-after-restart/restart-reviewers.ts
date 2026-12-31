// @ts-check
/**
 * The reviewers a restart left without a pane or a turn, started again on the pass that reads the restart (HEY-141)
 *
 * A RESTART TAKES A REVIEWER'S PROCESS AND LEAVES THE BOARD'S RECORD OF IT. The pool starts a head once, so a head whose reviewer went with herdr or with the host waits for a sweep to notice, and one whose pane herdr restored
 * reads `working` although no turn runs in it (HEY-550): what such a pane shows is history. So a reviewer started before herdr is judged by that time, never by its screen. On 2026-12-16 herdr was OOM-killed, and the reviewer of a11ign/announcement-emulator#97 gave no verdict for 80 minutes, until a person asked `review{restart:true}`. So the pass
 * that reads a restart asks of every pull request with a started reviewer whether it is lost, and starts a lost one again by the board's own path behind that request. The question and the restart are one look at the pull
 * request (`oneLookAtATime`), so no sweep starts a reviewer between them.
 *
 * A LOOK THE BOARD IS REPLACED DURING IS MADE AGAIN (HEY-382). `restarts.json` keeps it owed until it ends, and the next instance makes it as the restart that owes it. It is safe to make twice, because it judges each pull request by
 * what is on disk, on the code host and in herdr. A re-review started since that restart was read counts as cut short then, since the replaced board may have recorded its start and never had the port's answer.
 *
 * ONLY THE PULL REQUEST'S CURRENT HEAD IS JUDGED. `reviewerStarted` keeps the earlier heads too, and the port reads `gone` for each of them: a restart asked on their account would retire the reviewer of the current one.
 *
 * A HEAD WITH A REVIEW POSTED IS LEFT, unless herdr's own restart took a RE-REVIEW of it: one started after that review, less than a review's claim lease before herdr, with no verdict written since. A re-review that ended by
 * itself looks the same as a lost one later, so an older one is taken to have ended, and an instance's restart, which takes no pane, starts none again.
 *
 * A REVIEWER THAT RAN TO ITS END IS NOT LOST. A head whose verdict the door would not post waits on a person's answer (`asked`, HEY-82), or was refused over an earlier commit's block, recorded (`refusedOver`) or not yet (HEY-250). A verdict written and not yet posted is posted through the door, and a fresh reviewer is
 * started only where the door refuses it. A head the pool gave up on keeps its scheduled retry (A11-485), unless its restored pane reads `working`, which would hold the retry off.
 */
import { statSync } from "node:fs";

import { readAgentsAsync } from "../../agents/herdr-agents.ts";
import { attempt, attemptAsync, messageOf } from "../../lib/attempt.ts";
import { REVIEW_LEASE_MS } from "../../ticket-port/review-claim.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { log } from "../pool/pool-state.ts";
import { restartLostRereview, restartLostReviewer } from "../pool-reviewers/pool-review-by-hand.ts";
import type { LostTurnOption } from "../pool-reviewers/pool-review-by-hand.types.ts";
import { keepUnseenBlock } from "../pool-reviewers/pool-reviewers/head-standing.ts";
import { oneLookAtATime } from "../pool-reviewers/rereview-starts/look-guard.ts";
import { adoptRememberedReviewers } from "../pool-reviewers/reviewer-start-attempts/memory-file.ts";
import { isRefusedOverEarlier } from "../pool-reviewers/unposted-verdicts/kept-ask.ts";
import type { ReviewerRef, ReviewState } from "../reviewer-port/reviewer-port.ts";
import { answerableReview, earlierBlock, isReviewPostedAt, splitHeadKey, startOfLook } from "../reviewer-port/reviewer-port.ts";
import type { Lost, Pass, RestartRead, RestartSeams } from "./restart-reviewers.types.ts";

/** How long the board waits for herdr's listing, in ms, as the resume of the runs does. */
const LISTING_MS = 30_000;

/** The pass under way or last made for each pool, so a second restart is looked at after the first and never beside it. */
const PASSES = new WeakMap<PoolContext, Promise<void>>();

const liveSeams = (context: PoolContext): RestartSeams => ({
  listing: () => readAgentsAsync({ run: (arguments_) => context.herdrCall(arguments_, LISTING_MS), ...context.session }),
  review: (url, how) => restartLostReviewer(context, url, how),
  rereview: (url, how) => restartLostRereview(context, url, how),
  oneAtATime: (url, look) => oneLookAtATime(context, url, look),
  monotonicUs: () => Number(process.hrtime.bigint() / 1000n),
  log,
});

/**
 * Settles when every restart pass asked of the pool `context` has ended.
 * @param context the pool
 */
export const reviewerRestartsOf = (context: PoolContext): Promise<void> => PASSES.get(context) ?? Promise.resolve();

/**
 * Start again every reviewer the restart `read` left without a pane. Never rejects: what cannot be done is said, and the head is left to the ordinary sweep.
 *
 * @param context the pool
 * @param read which restart this is, and when herdr started
 * @param seams what the pass reaches outside the pool's memory
 */
export function restartReviewersAfter(context: PoolContext, read: RestartRead, seams: RestartSeams = liveSeams(context)): Promise<void> {
  const pass = passSayingFailure(context, read, seams);
  PASSES.set(context, pass);
  return pass;
}

async function passSayingFailure(context: PoolContext, read: RestartRead, seams: RestartSeams): Promise<void> {
  const passed = await attemptAsync(async () => {
    await reviewerRestartsOf(context);
    if (await didRestartLose(context, read, seams)) read.settle?.();
  });
  if (!passed.ok) seams.log(`the reviewers were not looked at after the ${read.restart} restart: ${messageOf(passed.error)}`);
}

/**
 * Goes through every pull request of the pool `ctx` with a started reviewer, over `seams`, for the `restart` with herdr's `herdrStartedAt` and, for a look made again, `resumedAt`. Answers whether the look is complete:
 * without herdr's listing (HEY-382), a pane herdr has not restored yet reads as gone.
 * @param context the pool
 */
async function didRestartLose(context: PoolContext, { restart, herdrStartedAt, resumedAt }: RestartRead, seams: RestartSeams): Promise<boolean> {
  const { reviewer } = context;
  if (reviewer === undefined) return true;
  adoptRememberedReviewers(context);
  const urls = new Set([...context.reviewerStarted].map((key) => splitHeadKey(key).url));
  if (urls.size === 0) return true;
  const herdrStartedMs = herdrStartedAt === null ? null : context.now() - (seams.monotonicUs() - Number(herdrStartedAt)) / 1000;
  const isListed = await seams.listing() !== null;
  const pass: Pass = { ctx: context, reviewer, seams, restart, herdrStartedMs, resumedAt };
  for (const url of urls) await restartPull(pass, url);
  return isListed;
}

/** {@link restartIfLost} of `url` in `pass`, with what it throws (a refusal to start, a code host that did not answer) said, so one pull request never stops the others. */
async function restartPull(pass: Pass, url: string): Promise<void> {
  const done = await attemptAsync(() => restartIfLost(pass, url));
  if (!done.ok) pass.seams.log(`${url}: its reviewer was not restarted after the ${pass.restart} restart, and is left to the sweep: ${messageOf(done.error)}`);
}

async function restartIfLost(pass: Pass, url: string): Promise<void> {
  await pass.seams.oneAtATime(url, async () => {
    const lost = await lostReviewerOf(pass, url);
    if (lost !== null) await replaceLost(pass, url, lost);
  });
}

/** Starts again in `pass` the reviewer `lost` of the pull request at `url`, under the look that found it lost, unless it had written its verdict and that is now posted. */
async function replaceLost(pass: Pass, url: string, lost: Lost): Promise<void> {
  const { seams, restart } = pass;
  if (!lost.posted && await didPostWrittenVerdict(pass, { pr: url, head: lost.head })) return;
  const { said } = await (lost.rereview ? seams.rereview : seams.review)(url, lost.turnLost === true ? { turnLost: true } : {});
  seams.log(said.startsWith("restarted: ") ? `${url}: ${lostWords(lost, restart)}, so a fresh reviewer was started at once` : `${url}: ${said}`);
}

/** How the log names what the `restart` did to the reviewer of `head`: a `rereview` is named as one, and `turnLost` says it still read as working. PURE. */
function lostWords({ head, rereview, turnLost }: Lost, restart: Pass["restart"]): string {
  const who = `the ${rereview ? "re-reviewer" : "reviewer"} for ${head.slice(0, 8)}`;
  return turnLost === true ? `${who} was started before the ${restart} restart, which ended its turn (its pane still read working)` : `${who} lost its pane in the ${restart} restart`;
}

/** The reviewer of the current head of `url` that the restart of `pass` left without a pane or a turn, or null. THROWS when the pull request cannot be read. */
async function lostReviewerOf(pass: Pass, url: string): Promise<Lost | null> {
  const state = await pass.ctx.codeHost.readReviewState(url, { fresh: true });
  if (state === null) throw new Error("the pull request could not be read");
  const { head } = state;
  const key = `${url}@${head}`;
  if (!pass.ctx.reviewerStarted.has(key) || await hasRunToItsEnd(asItStands(pass, { pr: url, head }), url, state)) return null;
  const posted = isReviewPostedAt(state.reviews, head);
  if (posted && !await isRereviewCutShort(pass, url, state)) return null;
  const rereview = posted || isRereviewOfEarlier(pass.ctx, key, state);
  const lost = await lostPaneOf(pass, { pr: url, head });
  return lost === null ? null : { head, rereview, posted, ...lost };
}

/** Whether the reviewer of the head of `state`, the pull request at `url`, ran to its end with a verdict the door would not post, as the pool `ctx` and its `reviewer` know it: a question a person is to answer (HEY-82), or a refusal over an earlier commit's block (HEY-250); or with word that it can give none (HEY-275), kept here when no sweep has seen it yet. The `reviewer` given says how its turn stands, as {@link asItStands} makes it. */
async function hasRunToItsEnd({ ctx, reviewer }: Pass, url: string, state: ReviewState): Promise<boolean> {
  const look = ctx.reviewerMemory.looks.get(`${url}@${state.head}`);
  if (await keepUnseenBlock({ ctx, reviewer, url, state })) return true;
  return look?.asked !== undefined || look?.refusedOver !== undefined || await isRefusedOverEarlier({ ctx, reviewer, url, state });
}

/**
 * Whether the reviewer of `head`, the one the key `key` names, with the `reviews` of its pull request, in the pool `ctx`, was re-reviewing the block of an earlier commit, which a rebase with an equal patch leaves (HEY-250): it is started again as that re-review, not as a first review.
 * @param context the pool
 */
function isRereviewOfEarlier(context: PoolContext, key: string, { reviews, head }: ReviewState): boolean {
  return context.reviewerRereviewed.has(key) && context.reviewerMemory.looks.get(key)?.rereview !== undefined && earlierBlock(reviews, head) !== null;
}

/** Whether herdr's restart of `pass` cut short a re-review of the head of `state`, the pull request at `url`: one started after the review it answers and shortly before herdr, with no verdict written since it started (a verdict the door refused is in the checkout). */
async function isRereviewCutShort(pass: Pass, url: string, state: ReviewState): Promise<boolean> {
  const { head } = state;
  const started = rereviewStartedAt(pass, `${url}@${head}`, state);
  return started !== null && isWithinRestartReach(pass, started) && !isWrittenSince(await pass.reviewer.verdictFileOf({ pr: url, head }), started);
}

/** When the re-review of the head `key` was started, by the pool of `pass`, after the review on `state` that it answers; null when none was. */
function rereviewStartedAt(pass: Pass, key: string, state: ReviewState): number | null {
  const { ctx } = pass;
  const answered = answerableReview(state.reviews, state.head);
  const look = ctx.reviewerMemory.looks.get(key);
  if (answered === null || look === undefined || !ctx.reviewerRereviewed.has(key)) return null;
  return look.at > answered.at ? startOfLook(look) : null;
}

/** Whether a start at `at` was less than a review's claim lease before the herdr restart of `pass`, or, for a look made again, since that restart was read. An instance's restart takes no pane, so no start is. */
function isWithinRestartReach(pass: Pass, at: number): boolean {
  const { restart, herdrStartedMs, resumedAt } = pass;
  if (restart === "instance" || herdrStartedMs === null) return false;
  if (resumedAt !== undefined && at >= resumedAt) return true;
  const ranFor = herdrStartedMs - at;
  return ranFor > 0 && ranFor < REVIEW_LEASE_MS;
}

/** Posts through the door the verdict the reviewer for `ref`, lost in `pass`, had written since it started, and answers whether it is now on the pull request: a reviewer that wrote one ran to its end, and its head is not reviewed again. */
async function didPostWrittenVerdict(pass: Pass, ref: ReviewerRef): Promise<boolean> {
  const { ctx, reviewer, restart, seams } = pass;
  const look = ctx.reviewerMemory.looks.get(`${ref.pr}@${ref.head}`);
  const started = look === undefined ? undefined : startOfLook(look);
  const file = await reviewer.verdictFileOf(ref);
  if (started === undefined || file === null || !isWrittenSince(file, started)) return false;
  const isPosted = "posted" in await reviewer.repostVerdict(ref, file);
  if (isPosted) seams.log(`${ref.pr}: the reviewer for ${ref.head.slice(0, 8)} lost its pane in the ${restart} restart after it wrote its verdict, which is posted`);
  return isPosted;
}

function isWrittenSince(file: string | null, since: number): boolean {
  if (file === null) return false;
  const written = attempt(() => statSync(file).mtimeMs);
  return written.ok && written.value >= since;
}

/**
 * What the restart of `pass` left of the reviewer for `ref`, or null when it is to be left alone. One the port does not read as working has lost its pane, unless the pool gave up on its head and has a retry scheduled.
 * herdr's own restart (a boot starts herdr too) ended every process in its panes, so one the port still reads as working has lost its turn when it was started before herdr (HEY-550). An instance's restart left every pane as it was,
 * and the port is believed.
 */
async function lostPaneOf(pass: Pass, ref: ReviewerRef): Promise<LostTurnOption | null> {
  if (await pass.reviewer.settled(ref) !== "working") return pass.ctx.reviewerReposts.get(`${ref.pr}@${ref.head}`)?.retryAt === undefined ? {} : null;
  return isTurnEndedByRestart(pass, ref) ? { turnLost: true } : null;
}

/** `pass`, whose reviewer reads the one for `ref` as ended when the restart ended its turn, although its restored pane reads as working. */
function asItStands(pass: Pass, ref: ReviewerRef): Pass {
  if (!isTurnEndedByRestart(pass, ref)) return pass;
  return { ...pass, reviewer: { ...pass.reviewer, settled: async () => "ended" } };
}

/** Whether the restart of `pass` ended the turn of the reviewer for `ref`: herdr's own did, to one started before it (HEY-550). */
function isTurnEndedByRestart(pass: Pass, ref: ReviewerRef): boolean {
  return pass.restart !== "instance" && didStartBeforeHerdr(pass, ref);
}

/**
 * Whether the reviewer for the head of `ref` in `ctx` was started before herdr, which started at `herdrStartedMs`. Its start is the later of its look's, written before the start, and the newest one counted for the head, written once the port says
 * the reviewer started: one started while herdr restarted is not taken as older than its pane, and neither is one whose start was not yet counted when the board was replaced.
 */
function didStartBeforeHerdr({ ctx, herdrStartedMs }: Pass, ref: ReviewerRef): boolean {
  const key = `${ref.pr}@${ref.head}`;
  const look = ctx.reviewerMemory.looks.get(key);
  const counted = ctx.reviewerMemory.starts.findLast((start) => start.key === key)?.at;
  const looked = look === undefined ? undefined : startOfLook(look);
  const isStartUnknown = counted === undefined && looked === undefined;
  if (herdrStartedMs === null || isStartUnknown) return false;
  return Math.max(counted ?? 0, looked ?? 0) < herdrStartedMs;
}
