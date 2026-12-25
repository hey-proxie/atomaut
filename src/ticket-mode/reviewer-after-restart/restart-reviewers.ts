// @ts-check
/**
 * The reviewers a restart left without a pane, started again on the pass that reads the restart (HEY-141)
 *
 * A RESTART TAKES A REVIEWER'S PROCESS AND LEAVES THE BOARD'S RECORD OF IT. The pool starts a head once, so a head whose reviewer went with herdr or with the host waits for a sweep to notice, and one whose pane herdr restored
 * with no agent in it reads `working` for good. On 2026-12-16 herdr was OOM-killed, and the reviewer of a11ign/announcement-emulator#97 gave no verdict for 80 minutes, until a person asked `review{restart:true}`. So the pass
 * that reads a restart asks of every pull request with a started reviewer whether it is gone, and starts a gone one again by the board's own path behind that request. The question and the restart are one look at the pull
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
 * started only where the door refuses it. A head the pool gave up on keeps its scheduled retry (A11-485), unless its restored pane reads `working`, which would hold the retry off for good.
 */
import { statSync } from "node:fs";
import { readAgentsAsync, type ListedAgent } from "../../agents/herdr-agents.ts";
import { attempt, attemptAsync, messageOf } from "../../lib/attempt.ts";
import { REVIEW_LEASE_MS } from "../../ticket-port/review-claim.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import type { Restart } from "../pool-resume/owed-runs.types.ts";
import { restartLostRereview, restartLostReviewer } from "../pool-reviewers/pool-review-by-hand.ts";
import type { HandReview } from "../pool-reviewers/pool-review-by-hand.types.ts";
import { adoptRememberedReviewers, keepUnseenBlock, isRefusedOverEarlier, oneLookAtATime } from "../pool-reviewers/pool-reviewers.ts";
import { log } from "../pool/pool-state.ts";
import { answerableReview, earlierBlock, reviewPostedAt, splitHeadKey, type ReviewerPort, type ReviewerRef, type ReviewState, startOfLook } from "../reviewer-port/reviewer-port.ts";

/** How long the board waits for herdr's listing, in ms, as the resume of the runs does. */
const LISTING_MS = 30_000;

/**
 * What the board read of the restart: which it was, and when herdr's service last started (systemd's monotonic clock of this boot, in microseconds), or null when that was never read. `resumedAt` is when the board
 * read a restart whose look an earlier instance did not end, and `settle` takes the owed look off the record.
 */
export type RestartRead = Readonly<{ restart: Restart; herdrStartedAt: string | null; resumedAt?: number | undefined; settle?: (() => void) | undefined }>;

/** What a pass reaches outside the pool's memory: herdr's listing, the two restarts, the one-look-at-a-time hold, the monotonic clock in microseconds and the log. */
export type RestartSeams = Readonly<{
  listing: () => Promise<readonly ListedAgent[] | null>;
  review: (url: string) => Promise<HandReview>;
  rereview: (url: string) => Promise<HandReview>;
  oneAtATime: <T>(url: string, look: () => Promise<T>) => Promise<T>;
  monotonicUs: () => number;
  log: (line: string) => void;
}>;

/** One pass over the started reviewers: the pool and its reviewer, the restart, when herdr started (epoch ms, null when unknown), the listing read once for the pass and, for a look made again, when the restart it is owed for was read. */
type Pass = Readonly<{ ctx: PoolContext; reviewer: ReviewerPort; seams: RestartSeams; restart: Restart; herdrStartedMs: number | null; agents: readonly ListedAgent[] | null; resumedAt: number | undefined }>;

/** A reviewer the restart left without a pane: the head it was on, whether it was re-reviewing it, and whether a review is `posted` there, which is the one it was to answer. */
type Lost = Readonly<{ head: string; rereview: boolean; posted: boolean }>;

/** The pass under way or last made for each pool, so a second restart is looked at after the first and never beside it. */
const PASSES = new WeakMap<PoolContext, Promise<void>>();

const liveSeams = (ctx: PoolContext): RestartSeams => ({
  listing: () => readAgentsAsync((args) => ctx.herdrCall(args, LISTING_MS), ctx.session),
  review: (url) => restartLostReviewer(ctx, url),
  rereview: (url) => restartLostRereview(ctx, url),
  oneAtATime: (url, look) => oneLookAtATime(ctx, url, look),
  monotonicUs: () => Number(process.hrtime.bigint() / 1000n),
  log,
});

/** Settles when every restart pass asked of the pool `ctx` has ended. */
export const reviewerRestartsOf = (ctx: PoolContext): Promise<void> => PASSES.get(ctx) ?? Promise.resolve();

/**
 * Start again every reviewer the restart `read` left without a pane. Never rejects: what cannot be done is said, and the head is left to the ordinary sweep.
 *
 * @param ctx the pool
 * @param read which restart this is, and when herdr started
 * @param seams what the pass reaches outside the pool's memory
 */
export function restartReviewersAfter(ctx: PoolContext, read: RestartRead, seams: RestartSeams = liveSeams(ctx)): Promise<void> {
  const pass = reviewerRestartsOf(ctx).then(async () => { if (await restartLost(ctx, read, seams)) read.settle?.(); })
    .catch((err: unknown) => seams.log(`the reviewers were not looked at after the ${read.restart} restart: ${messageOf(err)}`));
  PASSES.set(ctx, pass);
  return pass;
}

/**
 * Goes through every pull request of the pool `ctx` with a started reviewer, over `seams`, for the `restart` with herdr's `herdrStartedAt` and, for a look made again, `resumedAt`. Answers whether the look is complete:
 * without herdr's listing, a restored pane with no agent cannot be told from a working one.
 */
async function restartLost(ctx: PoolContext, { restart, herdrStartedAt, resumedAt }: RestartRead, seams: RestartSeams): Promise<boolean> {
  const { reviewer } = ctx;
  if (reviewer === undefined) return true;
  adoptRememberedReviewers(ctx);
  const urls = new Set([...ctx.reviewerStarted].map((key) => splitHeadKey(key).url));
  if (urls.size === 0) return true;
  const herdrStartedMs = herdrStartedAt === null ? null : ctx.now() - (seams.monotonicUs() - Number(herdrStartedAt)) / 1000;
  const pass: Pass = { ctx, reviewer, seams, restart, herdrStartedMs, resumedAt, agents: await seams.listing() };
  for (const url of urls) await restartPull(pass, url);
  return pass.agents !== null;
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
  if (!lost.posted && await postWrittenVerdict(pass, { pr: url, head: lost.head })) return;
  const { said } = await (lost.rereview ? seams.rereview : seams.review)(url);
  const who = `${lost.rereview ? "re-reviewer" : "reviewer"} for ${lost.head.slice(0, 8)}`;
  seams.log(said.startsWith("restarted: ") ? `${url}: the ${who} lost its pane in the ${restart} restart, so a fresh reviewer was started at once` : `${url}: ${said}`);
}

/** The reviewer of the current head of `url` that the restart of `pass` left without a pane, or null. THROWS when the pull request cannot be read. */
async function lostReviewerOf(pass: Pass, url: string): Promise<Lost | null> {
  const state = await pass.ctx.codeHost.readReviewState(url, { fresh: true });
  if (state === null) throw new Error("the pull request could not be read");
  const { head } = state;
  const key = `${url}@${head}`;
  if (!pass.ctx.reviewerStarted.has(key) || await ranToItsEnd(pass, url, state)) return null;
  const posted = reviewPostedAt(state.reviews, head);
  if (posted && !isRereviewCutShort(pass, url, state)) return null;
  const rereview = posted || isRereviewOfEarlier(pass.ctx, key, state);
  return await isPaneGone(pass, { pr: url, head }) ? { head, rereview, posted } : null;
}

/** Whether the reviewer of the head of `state`, the pull request at `url`, ran to its end with a verdict the door would not post, as the pool `ctx` and its `reviewer` know it: a question a person is to answer (HEY-82), or a refusal over an earlier commit's block (HEY-250); or with word that it can give none (HEY-275), kept here when no sweep has seen it yet. */
async function ranToItsEnd({ ctx, reviewer }: Pass, url: string, state: ReviewState): Promise<boolean> {
  const look = ctx.reviewerMemory.looks.get(`${url}@${state.head}`);
  if (await keepUnseenBlock({ ctx, reviewer, url, state })) return true;
  return look?.asked !== undefined || look?.refusedOver !== undefined || await isRefusedOverEarlier({ ctx, reviewer, url, state });
}

/** Whether the reviewer of `head`, the one the key `key` names, with the `reviews` of its pull request, in the pool `ctx`, was re-reviewing the block of an earlier commit, which a rebase with an equal patch leaves (HEY-250): it is started again as that re-review, not as a first review. */
function isRereviewOfEarlier(ctx: PoolContext, key: string, { reviews, head }: ReviewState): boolean {
  return ctx.reviewerRereviewed.has(key) && ctx.reviewerMemory.looks.get(key)?.rereview !== undefined && earlierBlock(reviews, head) !== null;
}

/** Whether herdr's restart of `pass` cut short a re-review of the head of `state`, the pull request at `url`: one started after the review it answers and shortly before herdr, with no verdict written since it started (a verdict the door refused is in the checkout). */
function isRereviewCutShort(pass: Pass, url: string, state: ReviewState): boolean {
  const { head } = state;
  const started = rereviewStartedAt(pass, `${url}@${head}`, state);
  return started !== null && isWithinRestartReach(pass, started) && !isWrittenSince(pass.reviewer.verdictFileOf({ pr: url, head }), started);
}

/** When the re-review of the head `key` was started, by the pool of `pass`, after the review on `state` that it answers; null when none was. */
function rereviewStartedAt(pass: Pass, key: string, state: ReviewState): number | null {
  const { ctx } = pass;
  const answered = answerableReview(state.reviews, state.head);
  const look = ctx.reviewerMemory.looks.get(key);
  if (!ctx.reviewerRereviewed.has(key) || answered === null || look === undefined) return null;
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
async function postWrittenVerdict(pass: Pass, ref: ReviewerRef): Promise<boolean> {
  const { ctx, reviewer, restart, seams } = pass;
  const look = ctx.reviewerMemory.looks.get(`${ref.pr}@${ref.head}`);
  const started = look === undefined ? undefined : startOfLook(look);
  const file = reviewer.verdictFileOf(ref);
  if (started === undefined || file === null || !isWrittenSince(file, started)) return false;
  const posted = "posted" in await reviewer.repostVerdict(ref, file);
  if (posted) seams.log(`${ref.pr}: the reviewer for ${ref.head.slice(0, 8)} lost its pane in the ${restart} restart after it wrote its verdict, which is posted`);
  return posted;
}

function isWrittenSince(file: string | null, since: number): boolean {
  if (file === null) return false;
  const written = attempt(() => statSync(file).mtimeMs);
  return written.ok && written.value >= since;
}

/**
 * Whether the restart of `pass` left the reviewer for `ref` without a pane. herdr's own restart (a boot starts herdr too) ended every process in its panes, so a reviewer started before it that the port still reads as working is gone
 * when herdr detects no agent in its pane. An instance's restart left every pane as it was, and the port is believed.
 */
async function isPaneGone(pass: Pass, ref: ReviewerRef): Promise<boolean> {
  if (await pass.reviewer.settled(ref) !== "working") return pass.ctx.reviewerReposts.get(`${ref.pr}@${ref.head}`)?.retryAt === undefined;
  if (pass.restart === "instance" || !startedBeforeHerdr(pass, ref)) return false;
  if (showsNoAgent(pass, ref.head)) return true;
  pass.seams.log(`${ref.pr}: the reviewer for ${ref.head.slice(0, 8)} was started before herdr's restart but still reads working, so it is left to the sweep`);
  return false;
}

/** Whether the reviewer for the head of `ref` in `ctx` was started before herdr, which started at `herdrStartedMs`. */
function startedBeforeHerdr({ ctx, herdrStartedMs }: Pass, ref: ReviewerRef): boolean {
  const look = ctx.reviewerMemory.looks.get(`${ref.pr}@${ref.head}`);
  const started = look === undefined ? undefined : startOfLook(look);
  return started !== undefined && herdrStartedMs !== null && started < herdrStartedMs;
}

/** Whether herdr's listing `agents` has the seat of the reviewer for `head`, by the seats `ctx` remembers, with no agent detected in any of its panes. A listing that could not be read says nothing. */
function showsNoAgent({ ctx, agents }: Pass, head: string): boolean {
  const seats = new Set([...ctx.reviewerMemory.heads].filter(([, at]) => at === head).map(([label]) => label));
  const holders = (agents ?? []).filter((agent) => seats.has(agent.label));
  return holders.length > 0 && holders.every((agent) => agent.status === "unknown");
}
