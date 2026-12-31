// @ts-check
/**
 * The answer for a head that already has a review: a request for a decision, or a block.
 *
 * A BLOCKED HEAD WHOSE TICKET'S DECISIONS CHANGED SINCE THE REVIEW IS REVIEWED AGAIN WITH `restart` (HEY-207), and so is one of which that cannot be told, when the ticket has a Decisions section.
 *
 * WHILE A RE-REVIEW OF THE HEAD IS UNDER WAY, AN ASK THAT STARTS NOTHING SAYS THAT (HEY-325): the answer that the head is already reviewed, with the verdict being looked at again, read as if nobody was looking.
 */
import type { ReviewState } from "../../reviewer-port/reviewer-port.ts";
import { isReviewPostedSince, standingBlock, startOfLook } from "../../reviewer-port/reviewer-port.ts";
import type { Ask, HandReview, RestartOption } from "../pool-review-by-hand.types.ts";
import { decisionsSinceReview } from "../pool-reviewers/head-standing.ts";
import { isBodyChangedSinceReview, namedCommitOf } from "../rereview-starts/answers-since.ts";
import { isReviewBlocked } from "../reviewer-start-attempts/head-holds.ts";
import { shortOf,STUCK_ADVICE } from "./hand-refusal.ts";
import { isStartable } from "./head-gate.ts";
import { restartRereview } from "./restarts.ts";
import type { DecisionsSince, RestartableOption } from "./reviewed-head-answers.types.ts";

/**
 * A head the reviewer asks a decision on, asked about without `restart`: nothing is started.
 *
 * @param ask the pool, reviewer and pull request
 * @param state what the code host says of it
 * @param reviewed why the head owes no review
 */
export async function answerAsked(ask: Ask, state: ReviewState, reviewed: string): Promise<HandReview> {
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
export async function answerBlocked(ask: Ask, state: ReviewState, { restart }: Readonly<RestartOption>): Promise<HandReview> {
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
