// @ts-check
/**
 * A person's start, or restart, of the reviewer for one pull request (HEY-5): `atomaut mcp`'s `review`, through the board's pull request routes (`pull-review-route.ts`).
 *
 * INSIDE THE BOARD, since the pool holds its reviewer memory and writes it whole: an edit of `reviewers.json` from outside is overwritten. A reviewer that started and never reviewed, one stuck on a dialog for example, keeps
 * its `url@head` in that memory, so nothing starts another for the head. A restart retires it (`ReviewerPort.retire`, which refuses one herdr reports as working), forgets the pull request as a merged one is forgotten, and starts again.
 *
 * THE POOL'S OWN START (`startFor`), so the reviewer is told what a sweep's is, and the head is recorded before the start and un-recorded when it is refused. It runs under the sweeps' one-look-at-a-time hold, so a sweep and a
 * person never start a reviewer each. A head that is approved is left alone, restart or not: nothing is retired for it. So is one with changes requested, unless the ticket's Decisions (HEY-207, below) or the pull request body (HEY-363) changed since its review.
 *
 * A BLOCKED HEAD WHOSE TICKET'S DECISIONS CHANGED SINCE THE REVIEW IS REVIEWED AGAIN WITH `restart` (HEY-207), and so is one of which that cannot be told, when the ticket has a Decisions section.
 *
 * WHILE A RE-REVIEW OF THE HEAD IS UNDER WAY, AN ASK THAT STARTS NOTHING SAYS THAT (HEY-325): the answer that the head is already reviewed, with the verdict being looked at again, read as if nobody was looking.
 *
 * A HEAD THE REVIEWER ASKS A DECISION ON IS REVIEWED AGAIN WITH `restart` (HEY-100): the old reviewer is retired and a re-review is started, which reads the ticket's Decisions. What the pool remembers of the head is kept, since its look is
 * what tells what changed.
 *
 * A REVIEWER A RESTART TOOK IS STARTED AGAIN BY THE BOARD (HEY-141): {@link restartLostReviewer}, and for a re-review, of a block as of a request for a decision, {@link restartLostRereview}. A person's ask is as above: it leaves a blocked head alone.
 * One whose restored pane still reads as working is retired all the same when the restart ended its turn (`turnLost`, HEY-550).
 *
 * A HEAD THE SWEEPS WOULD NOT START IS NOT ASKED FOR, one whose required checks have not settled green, unless they wait only for that review (`isWaitingOnlyForReview`): the reviewer refuses it, a refused head drops out of the early sweep until the board
 * restarts, and a restart would retire a reviewer with none to follow it.
 */
import { attempt, messageOf } from "../../lib/attempt.ts";
import type { ReviewBrief } from "../../plugins/contracts/reviewer.types.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { log } from "../pool/pool-state.ts";
import { checkVerdict } from "../pull-reading/check-verdict.ts";
import type { ReviewerPort, ReviewState } from "../reviewer-port/reviewer-port.ts";
import { answerableReview, earlierBlock, isReviewPostedAt, isReviewPostedSince, reviewVerdict, reviewWordAt, standingBlock, startOfLook } from "../reviewer-port/reviewer-port.ts";
import { startedWords } from "../reviewer-port/started-words.ts";
import { isStalled, writeStall } from "../reviewer-stall/record.ts";
import { retireReviewerAndScopes } from "./end-reviewer.ts";
import { isWaitingOnlyForReview } from "./pool-approval-coverage.ts";
import { carryEqualPatchApproval } from "./pool-equal-patch.ts";
import type { Ask, Asked, DecisionsSince, HandReview, LostTurnOption, RestartableOption, RestartOption } from "./pool-review-by-hand.types.ts";
import { adoptRememberedReviewers, decisionsSinceReview, forgetPull, isBodyChangedSinceReview, isReviewBlocked, namedCommitOf, oneLookAtATime, rememberReviewers, rereviewAgain, rereviewOnAsk, showStartRefusals, startFor } from "./pool-reviewers.ts";
import { paperworkHoldOf } from "./reviewer-start-attempts.ts";


/** Nothing was started: `status` is the route's (409 the pull request or its reviewer does not allow it, 503 the code host did not answer). */
export class HandReviewRefusal extends Error {
  readonly status: 409 | 503;
  constructor(status: 409 | 503, message: string) {
    super(message);
    this.status = status;
  }
}


const shortOf = (head: string): string => head.slice(0, 8);

const alreadyOn = (url: string, head: string): string => `a reviewer is already on ${url} at ${shortOf(head)}`;

const STUCK_ADVICE = "if it is stuck, restart: true retires it and starts another";

/**
 * Start the reviewer for the pull request at its current head, or say why none is started. THROWS {@link HandReviewRefusal} on a board that starts no reviewer, a pull request that cannot be read or is not open, a restart
 * the reviewer does not allow, a head whose checks have not settled green, and a start that is refused.
 *
 * @param context the pool
 * @param url the pull request's address
 * @param how `restart` retires the reviewer the pull request has before one is started
 */
export async function reviewByHand(context: PoolContext, url: string, how: Readonly<RestartOption>): Promise<HandReview> {
  const reviewer = requireReviewer(context);
  return oneLookAtATime(context, url, () => reviewNow({ ctx: context, reviewer, url }, how));
}

/**
 * The board's restart of a reviewer a restart left without a pane (HEY-141): a person's `restart`, counted as a restart in the reviewer figures. THE CALLER HOLDS THE PULL REQUEST'S LOOK (`oneLookAtATime`), so what it judged
 * lost is still lost when it is retired. THROWS {@link HandReviewRefusal} as {@link reviewByHand} does.
 *
 * @param context the pool
 * @param url the pull request's address
 * @param how `turnLost` retires a reviewer that reads as working, whose turn the restart ended
 */
export async function restartLostReviewer(context: PoolContext, url: string, how: LostTurnOption = {}): Promise<HandReview> {
  return reviewNow({ ctx: context, reviewer: requireReviewer(context), url, byBoard: true, ...how }, { restart: true });
}

/**
 * The board's restart of a re-review a restart left without a pane (HEY-141): the old reviewer is retired and the head is re-reviewed again, told what the lost one was told, whether the review it answers is a block or a request for
 * a decision. A head with neither is left as it is. THE CALLER HOLDS THE PULL REQUEST'S LOOK. THROWS {@link HandReviewRefusal} as {@link reviewByHand} does.
 *
 * @param context the pool
 * @param url the pull request's address
 * @param how `turnLost` retires a reviewer that reads as working, whose turn the restart ended
 */
export async function restartLostRereview(context: PoolContext, url: string, how: LostTurnOption = {}): Promise<HandReview> {
  const ask = { ctx: context, reviewer: requireReviewer(context), url, ...how };
  const state = await openStateOf(ask);
  const summoned = context.reviewerMemory.looks.get(`${url}@${state.head}`)?.rereview;
  if (!doesOweRereview(summoned, state)) return { said: `${url} at ${shortOf(state.head)} has no review to answer, so nothing is started` };
  return restartRereview({ ...ask, summoned }, state);
}

/** Whether a lost re-review, told `summoned`, answered a block among `reviews` of an earlier commit than `head`, which has no review of its own (HEY-250). PURE. */
const doesAnswerEarlier = (summoned: ReviewBrief["rereview"], { reviews, head }: Pick<ReviewState, "reviews" | "head">): boolean => summoned !== undefined && earlierBlock(reviews, head) !== null;

/** Whether a lost re-review, told `summoned`, still has a review of `reviews` to answer at `head`: its block or request for a decision there, or an earlier commit's block. PURE. */
const doesOweRereview = (summoned: ReviewBrief["rereview"], { reviews, head }: ReviewState): boolean => answerableReview(reviews, head) !== null || doesAnswerEarlier(summoned, { reviews, head });

/**
 * The reviewer of the board `ctx`. THROWS {@link HandReviewRefusal} when it starts none.
 *
 * @param context the pool
 */
export function requireReviewer(context: PoolContext): ReviewerPort {
  if (context.reviewer === undefined) throw new HandReviewRefusal(409, "this board starts no reviewer: none is enabled, drafts are on, or the reviewer cannot start on this host");
  return context.reviewer;
}

/**
 * {@link reviewByHand}, with no other look at the pull request under way. A start `ticket:review` made is taken in from the memory file first, so it is seen here, and a restart forgets it too.
 *
 * @param ask the pool, reviewer and pull request
 * @param how whether a restart was asked for
 * @param how.restart true to retire the reviewer the pull request has
 */
async function reviewNow(ask: Ask, { restart }: Readonly<RestartOption>): Promise<HandReview> {
  const state = await openStateOf(ask);
  adoptRememberedReviewers(ask.ctx);
  const reviewed = await reviewedWords(ask, state);
  if (reviewed === null) return restart ? restartReviewer(ask, state) : startUnlessStanding(ask, state);
  if (doesAskDecision(state)) return restart ? restartRereview(ask, state) : answerAsked(ask, state, reviewed);
  return reviewVerdict(state.reviews, state.head) === "not-convinced" ? answerBlocked(ask, state, { restart }) : { said: reviewed };
}

/**
 * A head the reviewer asks a decision on, asked about without `restart`: nothing is started.
 *
 * @param ask the pool, reviewer and pull request
 * @param state what the code host says of it
 * @param reviewed why the head owes no review
 */
async function answerAsked(ask: Ask, state: ReviewState, reviewed: string): Promise<HandReview> {
  const underWay = await rereviewUnderWayWords(ask, state, { restartable: true });
  return { said: underWay ?? `${reviewed}; restart: true starts a re-review that reads the ticket's Decisions` };
}

/**
 * What an ask that starts nothing answers while a re-review of the head is under way, or null when none is: a reviewer live for a head no re-review was started on is the first one, still closing, and one that has posted
 * since it started has finished.
 *
 * @param ask the pool, reviewer and pull request
 * @param state what the code host says of it
 * @param how what a restart would do, going by the review
 * @param how.restartable true when `restart: true` would start another reviewer, if the head's checks let it
 */
async function rereviewUnderWayWords(ask: Ask, state: ReviewState, { restartable }: Readonly<RestartableOption>): Promise<string | null> {
  const { ctx: context, reviewer, url } = ask;
  const { head } = state;
  if (!context.reviewerRereviewed.has(`${url}@${head}`) || hasRereviewPosted(ask, state) || !await reviewer.live({ pr: url, head })) return null;
  const advice = restartable && await isStartable(context, url, state) ? `; ${STUCK_ADVICE}` : "";
  return `a re-review of ${url} at ${shortOf(head)} is under way, so nothing is started${advice}`;
}

/**
 * Whether the re-review of `head` has posted its review, among `reviews`: one posted since the reviewer of the head's look was started, as the pool `ctx` remembers it for `url`.
 * @param context The pool context.
 * @param context.url The pull request's address.
 * @param context.ctx The pool context.
 */
function hasRereviewPosted({ ctx: context, url }: Ask, { reviews, head }: ReviewState): boolean {
  const look = context.reviewerMemory.looks.get(`${url}@${head}`);
  return look !== undefined && isReviewPostedSince(reviews, head, startOfLook(look));
}

/** What each answer to a blocked head adds to its sentence, by what is known of the ticket's Decisions since its review. */
const SINCE_BLOCK = { changed: "the ticket's Decisions changed since", unknown: "the board cannot tell whether the ticket's Decisions changed since" } as const;

const BODY_CHANGED = "the pull request's body changed since: restart: true starts a re-review that reads it";

/**
 * A head with changes requested is reviewed again with `restart` when the ticket's Decisions changed since the reviewer was last briefed, or that cannot be told (HEY-207); unchanged Decisions leave the block as it is, unless the pull request body changed since the review was started (HEY-363). A head whose re-reviewer said it could give no verdict (HEY-275) is reviewed again too, whatever the Decisions say, and the new re-reviewer is told what the last one was: only a restart or a new commit moves it on.
 *
 * @param ask the pool, reviewer and pull request
 * @param state what the code host says of it
 * @param how whether a restart was asked for
 * @param how.restart true to retire the reviewer the pull request has
 */
async function answerBlocked(ask: Ask, state: ReviewState, { restart }: Readonly<RestartOption>): Promise<HandReview> {
  if (restart && isReviewBlocked(ask.ctx, ask.url, state.head)) return restartRereview({ ...ask, summoned: ask.ctx.reviewerMemory.looks.get(`${ask.url}@${state.head}`)?.rereview }, state);
  const since = await decisionsSinceReview(ask.ctx, ask.url, state);
  const edited = isBodyChangedSinceReview(ask.ctx, ask.url, state);
  const answered = since !== "unchanged" || edited;
  if (answered && restart) return restartRereview(ask, state);
  const underWay = await rereviewUnderWayWords(ask, state, { restartable: answered || isReviewBlocked(ask.ctx, ask.url, state.head) });
  return { said: underWay ?? withWhatChanged(leftAloneWords(ask.url, state), { since, edited }) };
}

/** The answer that the blocked head of `state`, of the pull request at `url`, is already reviewed and nothing is started. PURE. */
function leftAloneWords(url: string, state: ReviewState): string {
  const named = namedCommitOf(standingBlock(state.reviews, state.head));
  const elsewhere = named === null || state.head.startsWith(named) ? "" : ` (the review names ${named})`;
  return `already reviewed at ${shortOf(state.head)}${elsewhere}: changes requested, so nothing is started for ${url}`;
}

/** The answer `reviewed` to an ask that leaves a blocked head alone, with what changed since its review (the Decisions, by `since`, and the body, when `edited`) and that a restart would read it. PURE. */
function withWhatChanged(reviewed: string, { since, edited }: Readonly<DecisionsSince>): string {
  const decided = since === "unchanged" ? [] : [`${SINCE_BLOCK[since]}: restart: true starts a re-review that reads them`];
  return [reviewed, ...decided, ...(edited ? [BODY_CHANGED] : [])].join("; ");
}

/** Whether the reviewer's verdict on the head of `state` is `needs a decision`. */
const doesAskDecision = (state: ReviewState): boolean => reviewVerdict(state.reviews, state.head) === "needs-decision";

/**
 * The pull request's review state, read afresh, when it is open.
 *
 * @param ask the pool and pull request
 */
async function openStateOf(ask: Ask): Promise<ReviewState> {
  const { ctx: context, url } = ask;
  const state = await context.codeHost.readReviewState(url, { fresh: true });
  const pull = state === null ? null : await context.codeHost.readPullState(url);
  if (state === null || pull === null) throw new HandReviewRefusal(503, `${url} could not be read from the code host: nothing was started or retired`);
  if (pull !== "OPEN") throw new HandReviewRefusal(409, `${url} is ${pull.toLowerCase()}, so nothing reviews it`);
  return state;
}

/**
 * Why the head owes no review, as a sweep judges it (a posted review, or an approval carried from an equal patch), or null when it owes one.
 *
 * @param ask the pool and pull request
 * @param state what the code host says of it
 */
async function reviewedWords(ask: Ask, state: ReviewState): Promise<string | null> {
  const { ctx: context, url } = ask;
  const carried = await carryEqualPatchApproval(context, url, { state, remember: () => rememberReviewers(context) });
  if (!carried && !isReviewPostedAt(state.reviews, state.head)) return null;
  return `already reviewed at ${shortOf(state.head)}: ${reviewWordAt(state.reviews, state.head) ?? "approved at an equal patch"}, so nothing is started for ${url}`;
}

/**
 * Start the reviewer, unless one is live for the head or one was started for it.
 *
 * @param ask the pool, reviewer and pull request
 * @param state what the code host says of it
 */
async function startUnlessStanding(ask: Ask, state: ReviewState): Promise<HandReview> {
  const standing = await standingWords(ask, state);
  if (standing !== null) return { said: standing };
  await requireStartable(ask, state);
  return startNow(ask, state, "start");
}

/**
 * THROWS {@link HandReviewRefusal}, before anything is started or retired, for a head no sweep would start.
 *
 * @param ask the pool and pull request
 * @param state what the code host says of it
 */
async function requireStartable(ask: Ask, state: ReviewState): Promise<void> {
  const missing = await isStartable(ask.ctx, ask.url, state) ? await paperworkHoldOf(ask.ctx, ask.url, state) : undefined;
  if (missing === null) return;
  if (missing !== undefined) throw new HandReviewRefusal(409, missing);
  throw new HandReviewRefusal(409, `${ask.url} at ${shortOf(state.head)}: ${notGreenWords(state)}, so nothing is started or retired`);
}

/**
 * Why a head no sweep would start is refused, in the words `pr` shows too (HEY-329).
 *
 * @param state what the code host says of the pull request
 */
function notGreenWords(state: ReviewState): string {
  const verdict = checkVerdict(state);
  return `its required checks have not settled green${verdict.green ? "" : ` (${verdict.reason})`}`;
}

/**
 * Whether a sweep would start a reviewer on the head, as far as its checks say.
 *
 * @param context the pool
 * @param url the pull request's address
 * @param state what the code host says of the pull request
 */
async function isStartable(context: PoolContext, url: string, state: ReviewState): Promise<boolean> {
  return state.settled || isWaitingOnlyForReview(context, url, state);
}

/**
 * Why a start without a restart starts nothing: a reviewer is live for the head, or one was started for it. Null when neither.
 *
 * @param ask the pool, reviewer and pull request
 * @param state what the code host says of it
 */
async function standingWords(ask: Ask, state: ReviewState): Promise<string | null> {
  const { ctx: context, reviewer, url } = ask;
  const { head } = state;
  if (await reviewer.live({ pr: url, head })) return `${alreadyOn(url, head)}; ${STUCK_ADVICE}`;
  return context.reviewerStarted.has(`${url}@${head}`) ? `a reviewer was already started for ${url} at ${shortOf(head)}, so none is started again; ${STUCK_ADVICE}` : null;
}

/**
 * Retire the pull request's reviewer, forget it, and start another. A retire that is refused forgets nothing.
 *
 * @param ask the pool, reviewer and pull request
 * @param state what the code host says of it
 */
async function restartReviewer(ask: Ask, state: ReviewState): Promise<HandReview> {
  await requireStartable(ask, state);
  await retireReviewer(ask, state.head);
  forgetPull(ask.ctx, ask.url);
  return startNow(ask, await stateAfterRetire(ask, state), "restart");
}

/**
 * Retire the reviewer of a head whose review is being answered, a request for a decision (HEY-100) or a block (HEY-141), and start a re-review of it. A head that moved or was ruled on during the retire is treated as what it has
 * become: a new head owes a first review, and a ruled one owes none.
 *
 * @param ask the pool, reviewer and pull request
 * @param state what the code host says of it
 */
async function restartRereview(ask: Ask, state: ReviewState): Promise<HandReview> {
  const { ctx: context, url } = ask;
  await requireStartable(ask, state);
  await retireReviewer(ask, state.head);
  const now = await stateAfterRetire(ask, state);
  if (doesAskDecision(now)) return startNow(ask, now, "restart-decision");
  if (!doesAskDecision(state) && isStillBlocked(ask.summoned, state, now)) return startNow(ask, now, "restart-block");
  const reviewed = await reviewedWords(ask, now);
  if (reviewed !== null) return { said: `the reviewer was retired; ${reviewed}` };
  forgetPull(context, url);
  return startNow(ask, now, "restart");
}

/**
 * Whether the block a re-review answered still stands `now` the old reviewer is retired: one at the head, or, for a re-review told `summoned`, an earlier commit's among `reviews` at a `head` that has not moved since `before`. PURE.
 */
function isStillBlocked(summoned: ReviewBrief["rereview"], before: ReviewState, { reviews, head }: ReviewState): boolean {
  if (standingBlock(reviews, head) !== null) return true;
  return head === before.head && doesAnswerEarlier(summoned, { reviews, head });
}

/**
 * Retire the pull request's reviewer, a stalled one (HEY-260), or one whose turn a restart ended (`turnLost`, HEY-550), although herdr calls it working. A person's restart of a stalled one gives the reviewer started next its own continues and replacement, on the fallback model. THROWS {@link HandReviewRefusal} when the reviewer does not allow it.
 *
 * @param ask the pool, reviewer and pull request
 * @param head the pull request's head
 */
async function retireReviewer(ask: Ask, head: string): Promise<void> {
  const { stateDir: stateDirectory } = ask.ctx.settings;
  const key = `${ask.url}@${head}`;
  const read = attempt(() => isStalled(stateDirectory, key));
  const stalled = read.ok && read.value;
  const how = stalled || ask.turnLost === true ? { stalled: true as const } : undefined;
  const retired = await retireReviewerAndScopes(ask.ctx, ask.reviewer, { pr: ask.url, how });
  const unread = read.ok ? "" : `; whether it is stalled cannot be read: ${messageOf(read.error)}`;
  if ("refusal" in retired) throw new HandReviewRefusal(409, `not restarted, and nothing was forgotten: ${retired.refusal}${unread}`);
  if (retired.report !== null) log(retired.report);
  if (stalled && ask.byBoard !== true) await writeStall(stateDirectory, key, { fallback: true });
}

/**
 * The review state once a reviewer is retired, read afresh: a retire can outlast what the read before it is good for, and the head can have moved. THROWS {@link HandReviewRefusal} when the head is now one no sweep would start.
 *
 * @param ask the pool and pull request
 * @param before what was read before the retire, used when the code host does not answer
 */
async function stateAfterRetire(ask: Ask, before: ReviewState): Promise<ReviewState> {
  const { ctx: context, url } = ask;
  const state = await context.codeHost.readReviewState(url, { fresh: true }) ?? before;
  if (await isStartable(context, url, state)) return state;
  throw refusedStart(`review ${url} at ${shortOf(state.head)}`, "restart", notGreenWords(state));
}


/** What the answer says before the start's own words, by what was asked. */
const SAID_FIRST: Readonly<Record<Asked, string>> = { start: "", restart: "restarted: ", "restart-decision": "restarted: re-review of the request for a decision: ", "restart-block": "restarted: re-review of the block: " };

/**
 * Start the reviewer for the head as a sweep does, record it in the board's log, and say what started. A start with no label is one that found a reviewer herdr already lists for the head, and took it as its own.
 *
 * @param ask the pool, reviewer and pull request
 * @param state what the code host says of it
 * @param asked whether a reviewer was retired for this start, and what kind of review is started
 */
async function startNow(ask: Ask, state: ReviewState, asked: Asked): Promise<HandReview> {
  const [{ ctx: context, url }, named] = [ask, `review ${ask.url} at ${shortOf(state.head)}`];
  const started = await startKind(ask, state, asked);
  showStartRefusals(context, url);
  const refusal = started.skipped === "paperwork" ? await paperworkHoldOf(context, url, state) : started.refusal;
  if (refusal !== null) throw refusedStart(named, asked, refusal);
  if (started.label === undefined) return { said: started.skipped === "fit" ? unfitWords(named, asked) : alreadyOn(url, state.head) };
  const isRestarted = asked !== "start";
  log(`operator: ${named}: ${isRestarted ? `restarted: retired the reviewer and started ${started.label}` : `started ${started.label}`}`);
  const words = startedWords({ label: started.label, tookOver: started.tookOver ?? undefined, unclaimed: started.unclaimed }, url, state.head);
  return { said: `${SAID_FIRST[asked]}${words}` };
}

/** What is answered for `named` when the host has no room for the review `asked` for (HEY-143): the board starts it once it fits, a re-review that replaces a retired reviewer included. PURE. */
function unfitWords(named: string, asked: Asked): string {
  const retired = asked === "start" ? "" : "the old reviewer was retired, and ";
  return `${named}: ${retired}no reviewer was started, since the host cannot take one now; the board starts it once it fits (board_status says why)`;
}

/**
 * The start itself: a re-review of the review the head has, or a first review, which the board's own restart counts as a restart in the reviewer figures (A11-519).
 *
 * @param ask the pool, reviewer and pull request
 * @param state what the code host says of it
 * @param asked what was asked
 */
async function startKind(ask: Ask, state: ReviewState, asked: Asked): ReturnType<typeof startFor> {
  const { ctx: context, reviewer, url, byBoard, summoned } = ask;
  if (asked !== "restart-decision" && asked !== "restart-block") return startFor(context, reviewer, { url, state, how: byBoard === true ? { restarts: true } : {} });
  return summoned === undefined ? rereviewOnAsk({ ...ask, state }) : rereviewAgain({ ...ask, state }, summoned);
}

/**
 * The refusal of a start the reviewer did not make, recorded in the board's log.
 *
 * @param named the pull request and head, as the log and the refusal name them
 * @param asked whether a reviewer was retired for this start
 * @param refusal why the reviewer did not start
 */
function refusedStart(named: string, asked: Asked, refusal: string): HandReviewRefusal {
  const why = `${asked === "start" ? "" : "the old reviewer was retired, and "}no reviewer was started: ${refusal}`;
  log(`operator: ${named}: ${why}`);
  return new HandReviewRefusal(409, `${named}: ${why}`);
}
