/**
 * The re-review of a head that already has a review: when one is owed for an answer to it, and the round it counts.
 */
import { isReviewHeld } from "../merge-holds/on-purpose.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { log, update } from "../pool/pool-state.ts";
import { heldBy } from "../pool/standoff/pool-standoff/rereview-record.ts";
import type { Entry } from "../queue/queue-entries-and-outcomes.ts";
import { hasRoundsLeft } from "../queue/queue-transitions.ts";
import { canRereview, canRereviewDecision, countRereview, logRereview, rereviewAtCap } from "../queue/review/queue-rereview.ts";
import type { Look } from "../reviewer-port/reviewer-memory-file.types.ts";
import type { ReviewState } from "../reviewer-port/reviewer-port.ts";
import { decisionVerdict, earlierBlock, reviewerLogin, standingBlock } from "../reviewer-port/reviewer-port.ts";
import { isWaitingOnlyForReview } from "./pool-approval-coverage/waiting-for-review.ts";
import type { Allowance, AnsweredStart, AnswerWords, RepliesAndAnswers, RereviewQuery, RereviewRecord, ReviewAnswerState, ReviewerAtHead, ReviewsToAnswer, RoundAnswer } from "./rereview-starts.types.ts";
import { editedSince, isAnswered, isAnswerOwed, personAnsweredSince } from "./rereview-starts/answers-since.ts";
import { leaveIfTaken, oneLookAtATime } from "./rereview-starts/look-guard.ts";
import { repliesToQuote } from "./rereview-starts/replies.ts";
import { owedRereview, startRereview } from "./rereview-starts/rereview-start.ts";
import type { AnsweredBy, ReviewedHead, StartAnswer } from "./reviewer-start-attempts.types.ts";
import { isStillBlockedAt } from "./reviewer-start-attempts/head-holds.ts";

/** The words for each part of {@link AnsweredBy} that can answer a review, in the order they are said. */
const HOW_ANSWERED = [["changed", "by editing the description"], ["decided", "by a change to the ticket's Decisions"], ["amended", "by the planner's amendment of a decision"], ["session", "by the session's answer to an ask"]] as const;

/** What answered a review (`answeredBy`), in the words a hand-back and a round's log use: each part that holds something, or none of them (a reply). */
const answeredHow = (answeredBy: AnsweredBy): string => HOW_ANSWERED.filter(([part]) => answeredBy[part].length > 0).map(([, words]) => words).join(" and ") || "in a reply";

/** How the run's hand-back names the review of `url` at `head` it did not re-review: `what` it was (a block, or a request for a decision), and `how` it was answered ("by editing the description", "in a reply"). */
const answeredWords = (url: string, head: string, { what, how }: Readonly<AnswerWords>): string => `${reviewerLogin()}'s ${what} on ${url} at ${head.slice(0, 8)} was answered ${how}, and the board does not review it again`;

/**
 * The reviewer a look of the head of `on` has started by now: `first` when the look started one, and otherwise a re-review the head is owed or that the next
 * look asks for.
 */
export async function startedOf(on: ReviewedHead, first: StartAnswer | null): Promise<StartAnswer | null> {
  const { ctx: context, reviewer, url, state } = on;
  if (first !== null) return first;
  if (isReviewHeld(context, url)) return null;
  return await owedRereview(on) ?? await rereviewFor({ ctx: context, reviewer, url, state });
}

/** A re-review that is one of the run's rounds: any but the one a person's answer summons. */
const ONE_ROUND: Allowance = { admits: (entry) => canRereview(entry), stopsAt: (entry) => !hasRoundsLeft(entry), record: (queue, key, { now, answered }) => countRereview(queue, key, { now, answered }) };

/** The re-review of a `needs a decision` a person has answered, which is none of the run's rounds. */
const NO_ROUND: Allowance = { admits: (entry) => canRereviewDecision(entry), stopsAt: () => false, record: (queue, key, event) => logRereview(queue, key, event) };

/**
 * A RE-REVIEW OF A HEAD THAT STAYS BLOCKED, WHEN SOMETHING NEW ANSWERS THE BLOCK (A11-156, A11-235): when the reviewer's newest review at the head is its `not convinced`, no reviewer is live for the head, and the checks are green,
 * the reviewer is started once more for the same head if the pull request body now differs from the body of the head's last look, or a reply to the block has been posted since the block AND the last look by the board's own account or a person
 * the org declares, or the ticket's Decisions differ from the ones the head's last look was briefed with (A11-250; a person's decision answers a block as a reply does). The brief carries the changed lines and the replies, and any reply or new description
 * line that claims a person decided something and does not link the ticket (`unsupported`), so the reviewer checks the answer, and it still reads the whole diff. A head with no look (started before looks were kept) is re-reviewed by a reply only, and
 * never again if it was re-reviewed then. Every start records a look, so a re-review needs something new each time: a reply the reviewer still rejects cannot summon it again without new work.
 *
 * For a pull request a run holds, the re-review waits only while the run's worker is working (`canRereview`, A11-274), so the reviewer never reads a body the worker is still editing, and counts as one of the run's rounds
 * (`countRereview`): with none left the run goes to the cap round's deciding agent, or to a person when the board does not watch it (A11-495), and no reviewer starts. A pull request no run holds has no rounds and no cap.
 *
 * A `needs a decision` A PERSON HAS ANSWERED (HEY-100), by a change to the ticket's Decisions or an ask of the run their session answered after the reviewer asked, is reviewed again whatever rounds are left, and counts none
 * ({@link canRereviewDecision}): the cap ends a dispute between worker and reviewer, and a person's answer is no part of one. So is one the door refused at an equal patch over a standing block (HEY-146): the ask is kept on the head's look, and the answer
 * counts from the time it was kept. The brief of that re-review stays a block's (`askedDecision` absent), since the door refuses a second verdict over a block. Anything else that answers it, a worker's reply say, is held to the rules above, so the board cannot loop on it.
 *
 * Whether the run may be re-reviewed is asked before the description and the plan are compared: a plan that cannot be read is logged, and must not be on every sweep of a run at work.
 *
 * Returns the start's answer for the head of `state` of the pull request at `url`, or null when nothing was asked of `reviewer`, the reviewer of the pool `context`.
 */
async function rereviewFor({ ctx: context, reviewer, url, state }: ReviewerAtHead): Promise<StartAnswer | null> {
  const { head } = state;
  const look = context.reviewerMemory.looks.get(`${url}@${head}`);
  const { block, answered } = reviewToAnswer(look, state);
  if (answered === null || !await isRereviewable({ ctx: context, reviewer, url, state, look })) return null;
  const on = { ctx: context, reviewer, url, state };
  return oneRoundAtATime(context, url, () => answerReview(on, { look, block, answered }));
}

/**
 * Runs `answer`, which may spend a round of the run that holds `url`, after any other answering a pull request of the same run: a sweep goes on while a claim waits (HEY-337), and the round is counted only once
 * the reviewer has started, so two at once would both take the last one.
 * @param context the pool
 * @param url the pull request answered
 * @param answer what reads the run's rounds, starts and counts
 */
function oneRoundAtATime<T>(context: PoolContext, url: string, answer: RoundAnswer<T>): Promise<T> {
  const held = heldBy(context, url);
  if (held === undefined) return answer();
  const rounds = `rounds of ${held.ticket.key}`;
  leaveIfTaken(context, url, rounds);
  return oneLookAtATime(context, rounds, answer);
}

/** Starts the re-review that what answered the review `answered` of the head of `on` asks for, when something did and its run has a round for it; `look` is the head's last and `block` the standing one. */
async function answerReview(on: ReviewedHead, { look, block, answered }: ReviewAnswerState): Promise<StartAnswer | null> {
  const { ctx: context, url } = on;
  const held = heldBy(context, url);
  const isOwed = isAnswerOwed(look, block);
  const fromPerson = personAnsweredSince(on, held, { answered, look, block });
  const allowance = isOwed && isAnswered(fromPerson) ? NO_ROUND : ONE_ROUND;
  if (held !== undefined && !allowance.admits(held)) return null;
  const answeredBy = { ...fromPerson, ...(await editedSince(on, held, { answered, look })) };
  const replies = await repliesToQuote(on, Math.max(answered.at, look?.at ?? 0));
  if (replies === null) return null;
  return startAnsweredReview({ on, held, allowance, answeredBy, replies, owed: isOwed, block });
}

async function startAnsweredReview({ on, held, allowance, answeredBy, replies, owed, block }: AnsweredStart): Promise<StartAnswer | null> {
  const { ctx: context, url, state } = on;
  if (!await isAnsweredWhileOpen(context, url, { replies, answeredBy })) return null;
  const answer = { how: answeredHow(answeredBy), what: owed ? "request for a decision" : "block" };
  if (held !== undefined && allowance.stopsAt(held)) {
    unreviewedAtCap(context, held, answeredWords(url, state.head, answer));
    return null;
  }
  const started = await startRereview(on, { ...answeredBy, replies, askedDecision: block === null });
  recordRereviewOf(context, { held, allowance, answer, started });
  return started;
}

async function isAnsweredWhileOpen(context: PoolContext, url: string, { replies, answeredBy }: RepliesAndAnswers): Promise<boolean> {
  const isUnanswered = [replies, answeredBy.changed, answeredBy.decided, answeredBy.amended, answeredBy.session].every((answer) => answer.length === 0);
  return !isUnanswered && (await context.codeHost.readPullState(url)) === "OPEN";
}

/**
 * The review of `reviews` at `head` that an answer may summon a re-review of, `answered`, and the reviewer's `block` among them: the one at the head of `state`, or the earlier commit's that the head's `look` says its verdict was refused over (HEY-250). With no block,
 * the head's `needs a decision` is the one. PURE.
 */
function reviewToAnswer(look: Look | undefined, { reviews, head }: ReviewState): ReviewsToAnswer {
  const block = standingBlock(reviews, head) ?? (look?.refusedOver === undefined ? null : earlierBlock(reviews, head));
  return { block, answered: block ?? decisionVerdict(reviews, head) };
}

/**
 * Records a re-review the pool `context` started: when a run holds `url` and the start went ahead -- neither refused nor skipped -- the ticket's re-review
 * count takes the event. `held` is the run holding the pull request, `allowance` the rounds the head has, `answer` what answered it, and `started` the
 * start's answer.
 */
function recordRereviewOf(context: PoolContext, { held, allowance, answer, started }: RereviewRecord): void {
  if (held === undefined || started.refusal !== null || started.skipped !== undefined) return;
  const event = { now: context.now(), answered: `the ${answer.what} was answered ${answer.how}` };
  update(context, (queue) => allowance.record(queue, held.ticket.key, event));
}

/**
 * Routes the run that holds a block it has no round left to answer to the cap round's deciding agent (A11-495), or hands it to a person (once) when the board does not watch it, instead of starting the reviewer (A11-235).
 * @param context the pool
 * @param held the run that holds the pull request
 * @param answered the line that says what answered the review
 */
function unreviewedAtCap(context: PoolContext, held: Entry, answered: string): void {
  if (held.handedBack !== undefined) return;
  log(`${held.ticket.key}: ${answered}; it has no round left`);
  update(context, (queue) => rereviewAtCap(queue, held.ticket.key, { answered, now: context.now() }));
}

/**
 * Whether the head's block may be looked at again now: the checks have settled (or wait only for this review: red for approval coverage, A11-549, or kept from green by the board's review hold, HEY-391), no reviewer is live for the head, and it was not re-reviewed before looks were kept (such a head has no look to compare with, and
 * A11-156's one re-review by reply is spent). Nor may one whose re-reviewer said it can give no verdict (HEY-275), whatever answers the block: the next reviewer would meet the same obstacle, and would spend a round on it.
 * @param query what is asked of the head
 * @param query.ctx the pool
 * @param query.reviewer the reviewer port
 * @param query.url the pull request's address
 * @param query.state the pull request's review state
 * @param query.look the head's last look, if any
 */
async function isRereviewable(query: RereviewQuery): Promise<boolean> {
  const { ctx: context, reviewer, url, state, look } = query;
  const spent = look === undefined && context.reviewerRereviewed.has(`${url}@${state.head}`);
  return !spent && !isStillBlockedAt(context, url, state) && (state.settled || await isWaitingOnlyForReview(context, url, state)) && !await reviewer.live({ pr: url, head: state.head });
}
