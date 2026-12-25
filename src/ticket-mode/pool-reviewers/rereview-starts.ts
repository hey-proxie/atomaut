/**
 * The re-review of a head that already has a review: what a re-review is asked and what answered the review, when one is owed, and the per-pull-request look guard the sweeps share.
 */
import { answerableReview, decisionVerdict, earlierBlock, replyAuthorsOf, reviewerLogin, type ReviewerPort, type ReviewState, canBeAnswered, reviewVerdict, standingBlock } from "../reviewer-port/reviewer-port.ts";
import type { Look } from "../reviewer-port/reviewer-memory-file.types.ts";
import { log, messageOf, update } from "../pool/pool-state.ts";
import { claimWaitsHeardBy } from "../outside-calls/claim-retry.ts";
import { waitsOnlyForReview } from "./pool-approval-coverage.ts";
import { type Entry, type Queue } from "../queue/queue-entries-and-outcomes.ts";
import { roundsLeft } from "../queue/queue-transitions.ts";
import { bodyAnswersBlock, countRereview, logRereview, rereviewAtCap, mayRereview, mayRereviewDecision } from "../queue/queue-rereview.ts";
import { answersSince, loadAnswers, MAX_RESULT_CHARS, sessionAnswersPath } from "../session-asks/session-answers.ts";
import { type PoolContext } from "../pool/pool-context.ts";
import { isPlanUnreadable, planDecisions } from "../pool-ticket-text/pool-ticket-text.ts";
import { heldBy } from "../pool/standoff/pool-standoff.ts";
import { isRereviewComment } from "../round-limits/standoff-words.ts";
import { bodyDigest } from "./body-digest.ts";
import type { Reply, Review } from "../../plugins/contracts/code-host.ts";
import type { ReviewBodyLine, ReviewBrief, ReviewerReply } from "../../plugins/contracts/reviewer.ts";
import { attempt } from "../../lib/attempt.ts";
import { type AnsweredBy, type ReviewedHead, type StartAnswer, decisionsChangeSince, type Answers, briefOf, rereviewBrief, startWith, rereviewKey, bodyOf, rememberReviewers, stillBlockedAt, changedLines } from "./reviewer-start-attempts.ts";

/** Who a re-review is told wrote what the person's session answered (HEY-100). */
const SESSION_AUTHOR = "the person's session";

/** The most of a session ask a re-review quotes, so a long one does not push its answer past {@link MAX_RESULT_CHARS}. */
const MAX_ASK_QUOTED = 1000;

/**
 * Whether a look's plan decisions are known: it recorded some, and they were read (a look taken when the plan had none, or could not be read, has nothing to compare).
 * @param recorded the plan decisions a look recorded, as text, empty when it recorded none
 */
const knowsPlan = (recorded: string): boolean => recorded !== "" && !isPlanUnreadable(recorded);

/** The words for each part of {@link AnsweredBy} that can answer a review, in the order they are said. */
const HOW_ANSWERED = [["changed", "by editing the description"], ["decided", "by a change to the ticket's Decisions"], ["amended", "by the planner's amendment of a decision"], ["session", "by the session's answer to an ask"]] as const;

/** What answered a review (`answeredBy`), in the words a hand-back and a round's log use: each part that holds something, or none of them (a reply). */
const answeredHow = (answeredBy: AnsweredBy): string => HOW_ANSWERED.filter(([part]) => answeredBy[part].length > 0).map(([, words]) => words).join(" and ") || "in a reply";

/** How the run's hand-back names the review of `url` at `head` it did not re-review: `what` it was (a block, or a request for a decision), and `how` it was answered ("by editing the description", "in a reply"). */
const answeredWords = (url: string, head: string, { what, how }: Readonly<{ what: string; how: string }>): string => `${reviewerLogin()}'s ${what} on ${url} at ${head.slice(0, 8)} was answered ${how}, and the board does not review it again`;

/** The looks under way, by pull request: a pull request is looked at by one sweep at a time (A11-356). */
const LOOKING = new WeakMap<PoolContext, Map<string, Promise<unknown>>>();

/**
 * The reviewer a look of the head of `on` has started by now: `first` when the look started one, and otherwise a re-review the head is owed or that the next
 * look asks for.
 */
export async function startedOf(on: ReviewedHead, first: StartAnswer | null): Promise<StartAnswer | null> {
  const { ctx, reviewer, url, state } = on;
  if (first !== null) return first;
  return await owedRereview(on) ?? await rereviewFor({ ctx, reviewer, url, state });
}

/** Whether `answer` holds anything a person answered. PURE. */
export const isAnswered = (answer: Pick<AnsweredBy, "decided" | "session">): boolean => answer.decided.length > 0 || answer.session.length > 0;

/** The time a session's answer must follow to answer the ask kept on `look`: when it was kept, or, for a look kept before that was recorded, when the look began; undefined for a look with no kept ask. PURE. */
export const keptAskSince = (look: Look | undefined): number | undefined => (look?.asked === undefined ? undefined : look.askedAt ?? look.at);

/** How a re-review of a run's head stands to the round cap: whether the run may be asked, whether a spent cap stops it, and what the run keeps of a started one (HEY-100). */
type Allowance = Readonly<{ admits: (entry: Entry) => boolean; stopsAt: (entry: Entry) => boolean; record: (queue: Queue, key: string, event: Readonly<{ now: number; answered: string }>) => Queue }>;

/** A re-review that is one of the run's rounds: any but the one a person's answer summons. */
const ONE_ROUND: Allowance = { admits: (entry) => mayRereview(entry), stopsAt: (entry) => !roundsLeft(entry), record: (queue, key, { now, answered }) => countRereview(queue, key, { now, answered }) };

/** The re-review of a `needs a decision` a person has answered, which is none of the run's rounds. */
const NO_ROUND: Allowance = { admits: (entry) => mayRereviewDecision(entry), stopsAt: () => false, record: (queue, key, event) => logRereview(queue, key, event) };

/**
 * A RE-REVIEW OF A HEAD THAT STAYS BLOCKED, WHEN SOMETHING NEW ANSWERS THE BLOCK (A11-156, A11-235): when the reviewer's newest review at the head is its `not convinced`, no reviewer is live for the head, and the checks are green,
 * the reviewer is started once more for the same head if the pull request body now differs from the body of the head's last look, or a reply to the block has been posted since the block AND the last look by the board's own account or a person
 * the org declares, or the ticket's Decisions differ from the ones the head's last look was briefed with (A11-250; a person's decision answers a block as a reply does). The brief carries the changed lines and the replies, and any reply or new description
 * line that claims a person decided something and does not link the ticket (`unsupported`), so the reviewer checks the answer, and it still reads the whole diff. A head with no look (started before looks were kept) is re-reviewed by a reply only, and
 * never again if it was re-reviewed then. Every start records a look, so a re-review needs something new each time: a reply the reviewer still rejects cannot summon it again without new work.
 *
 * For a pull request a run holds, the re-review waits only while the run's worker is working (`mayRereview`, A11-274), so the reviewer never reads a body the worker is still editing, and counts as one of the run's rounds
 * (`countRereview`): with none left the run goes to the cap round's deciding agent, or to a person when the board does not watch it (A11-495), and no reviewer starts. A pull request no run holds has no rounds and no cap.
 *
 * A `needs a decision` A PERSON HAS ANSWERED (HEY-100), by a change to the ticket's Decisions or an ask of the run their session answered after the reviewer asked, is reviewed again whatever rounds are left, and counts none
 * ({@link mayRereviewDecision}): the cap ends a dispute between worker and reviewer, and a person's answer is no part of one. So is one the door refused at an equal patch over a standing block (HEY-146): the ask is kept on the head's look, and the answer
 * counts from the time it was kept. The brief of that re-review stays a block's (`askedDecision` absent), since the door refuses a second verdict over a block. Anything else that answers it, a worker's reply say, is held to the rules above, so the board cannot loop on it.
 *
 * Whether the run may be re-reviewed is asked before the description and the plan are compared: a plan that cannot be read is logged, and must not be on every sweep of a run at work.
 *
 * Returns the start's answer for the head of `state` of the pull request at `url`, or null when nothing was asked of `reviewer`, the reviewer of the pool `ctx`.
 */
async function rereviewFor({ ctx, reviewer, url, state }: Readonly<{ ctx: PoolContext; reviewer: ReviewerPort; url: string; state: ReviewState }>): Promise<StartAnswer | null> {
  const { head } = state;
  const look = ctx.reviewerMemory.looks.get(`${url}@${head}`);
  const { block, answered } = reviewToAnswer(look, state);
  if (answered === null || !await rereviewable({ ctx, reviewer, url, state, look })) return null;
  const on = { ctx, reviewer, url, state };
  return oneRoundAtATime(ctx, url, () => answerReview(on, { look, block, answered }));
}

/**
 * Runs `answer`, which may spend a round of the run that holds `url`, after any other answering a pull request of the same run: a sweep goes on while a claim waits (HEY-337), and the round is counted only once
 * the reviewer has started, so two at once would both take the last one.
 * @param ctx the pool
 * @param url the pull request answered
 * @param answer what reads the run's rounds, starts and counts
 */
function oneRoundAtATime<T>(ctx: PoolContext, url: string, answer: () => Promise<T>): Promise<T> {
  const held = heldBy(ctx, url);
  if (held === undefined) return answer();
  const rounds = `rounds of ${held.ticket.key}`;
  leaveIfTaken(ctx, url, rounds);
  return oneLookAtATime(ctx, rounds, answer);
}

/** Lets a sweep that listens for `url` in the pool `ctx` go on when the look about to be made has to queue behind the one under way at `key`, which may be waiting for a claim (HEY-337). */
export function leaveIfTaken(ctx: PoolContext, url: string, key: string): void {
  if (LOOKING.get(ctx)?.has(key) === true) claimWaitsHeardBy(ctx, url)?.();
}

/** Starts the re-review that what answered the review `answered` of the head of `on` asks for, when something did and its run has a round for it; `look` is the head's last and `block` the standing one. */
async function answerReview(on: ReviewedHead, { look, block, answered }: Readonly<{ look: Look | undefined; block: Review | null; answered: Review }>): Promise<StartAnswer | null> {
  const { ctx, url } = on;
  const held = heldBy(ctx, url);
  const owed = owesAnswer(look, block);
  const fromPerson = personAnsweredSince(on, held, { answered, look, block });
  const allowance = owed && isAnswered(fromPerson) ? NO_ROUND : ONE_ROUND;
  if (held !== undefined && !allowance.admits(held)) return null;
  const answeredBy = { ...fromPerson, ...editedSince(on, held, { answered, look }) };
  const replies = await repliesToQuote(on, Math.max(answered.at, look?.at ?? 0));
  if (replies === null) return null;
  return startAnsweredReview({ on, held, allowance, answeredBy, replies, owed, block });
}

async function startAnsweredReview({ on, held, allowance, answeredBy, replies, owed, block }: Readonly<{ on: ReviewedHead; held: Entry | undefined; allowance: Allowance; answeredBy: AnsweredBy; replies: readonly ReviewerReply[]; owed: boolean; block: Review | null }>): Promise<StartAnswer | null> {
  const { ctx, url, state } = on;
  if (!await answeredWhileOpen(ctx, url, { replies, answeredBy })) return null;
  const answer = { how: answeredHow(answeredBy), what: owed ? "request for a decision" : "block" };
  if (held !== undefined && allowance.stopsAt(held)) {
    unreviewedAtCap(ctx, held, answeredWords(url, state.head, answer));
    return null;
  }
  const started = await startRereview(on, { ...answeredBy, replies, askedDecision: block === null });
  recordRereviewOf(ctx, { held, allowance, answer, started });
  return started;
}

async function answeredWhileOpen(ctx: PoolContext, url: string, { replies, answeredBy }: Readonly<{ replies: readonly ReviewerReply[]; answeredBy: AnsweredBy }>): Promise<boolean> {
  const unanswered = [replies, answeredBy.changed, answeredBy.decided, answeredBy.amended, answeredBy.session].every((answer) => answer.length === 0);
  return !unanswered && (await ctx.codeHost.readPullState(url)) === "OPEN";
}

/**
 * The review of `reviews` at `head` that an answer may summon a re-review of, `answered`, and the reviewer's `block` among them: the one at the head of `state`, or the earlier commit's that the head's `look` says its verdict was refused over (HEY-250). With no block,
 * the head's `needs a decision` is the one. PURE.
 */
function reviewToAnswer(look: Look | undefined, { reviews, head }: ReviewState): Readonly<{ block: Review | null; answered: Review | null }> {
  const block = standingBlock(reviews, head) ?? (look?.refusedOver === undefined ? null : earlierBlock(reviews, head));
  return { block, answered: block ?? decisionVerdict(reviews, head) };
}

/**
 * Records a re-review the pool `ctx` started: when a run holds `url` and the start went ahead -- neither refused nor skipped -- the ticket's re-review
 * count takes the event. `held` is the run holding the pull request, `allowance` the rounds the head has, `answer` what answered it, and `started` the
 * start's answer.
 */
function recordRereviewOf(ctx: PoolContext, { held, allowance, answer, started }: Readonly<{ held: Entry | undefined; allowance: Allowance; answer: { how: string; what: string }; started: StartAnswer }>): void {
  if (held === undefined || started.refusal !== null || started.skipped !== undefined) return;
  const event = { now: ctx.now(), answered: `the ${answer.what} was answered ${answer.how}` };
  update(ctx, (queue) => allowance.record(queue, held.ticket.key, event));
}

/**
 * What a person has answered a review with since the head's last look: the ticket's Decisions, and, for a request for a decision only (posted, or refused by the door and kept, HEY-146), what their session answered, which must be newer than `sessionSince` (by default the review and the look both).
 *
 * @param on the pull request at the head, in the pool `ctx`
 * @param held the run that holds the pull request, if one does
 * @param against the review `answered`, the head's `look`, the `block` that stands at the head (null when none does, and the review is then a request for a decision), and `sessionSince`, the time of a posted request's answer
 */
export function personAnsweredSince(on: ReviewedHead, held: Entry | undefined, against: Readonly<{ answered: Review; look: Look | undefined; block: Review | null; sessionSince?: number }>): Pick<AnsweredBy, "decided" | "session"> {
  const { answered, look, block, sessionSince = Math.max(answered.at, look?.at ?? 0) } = against;
  const sessionFrom = block === null ? sessionSince : keptAskSince(look) ?? sessionSince;
  return {
    decided: decisionsChangeSince(decisionsLookOf(on.ctx, on.url, on.state), held),
    session: owesAnswer(look, block) && held !== undefined ? sessionAnswersSince(on.ctx, held, sessionFrom) : [],
  };
}

/** Whether a person owes an answer over the head whose last look is `look`, and at which the `block` stands, or none does (HEY-146): its `needs a decision` is posted, or the door refused one over the block and the look kept it. PURE. */
const owesAnswer = (look: Look | undefined, block: Review | null): boolean => block === null || look?.asked !== undefined;

/**
 * The lines of the description and of the plan's decisions that changed since the head's last look, as an answer to a review.
 *
 * @param on the pull request at the head, in the pool `ctx`, whose `state` says what its description reads now
 * @param held the run that holds the pull request, if one does
 * @param against the review `answered` and the head's `look`
 */
export function editedSince(on: ReviewedHead, held: Entry | undefined, against: Readonly<{ answered: Review; look: Look | undefined }>): Pick<AnsweredBy, "changed" | "amended"> {
  const { ctx, state } = on;
  const { answered, look } = against;
  return { changed: bodyAnswersBlock(held, answered, bodyChangeSince(look, state)), amended: planChangeSince(ctx, look, held) };
}

/**
 * The pull request's replies to the review after `since`, as a re-review quotes them, or null when they could not be read. The board's own record of a refused re-review is a comment of its account, and answers nothing (A11-290).
 *
 * @param on the pull request's address and head, in the pool `ctx`
 * @param since the time the replies must be newer than
 */
export async function repliesToQuote(on: ReviewedHead, since: number): Promise<readonly ReviewerReply[] | null> {
  const { ctx, url, state } = on;
  const replies = await repliesAfter({ ctx, url, key: `${url}@${state.head}`, since });
  return replies?.filter(({ text }) => !isRereviewComment(text)).map(({ author, url: where, text }) => ({ author, url: where, text })) ?? null;
}

/**
 * The replies to the reviewer's block, posted after it by the board's own account or a person the org declares (`replyAuthorsOf`), or null when they could not be asked: the account the board acts
 * as cannot be read, or the code host does not answer. Null is never "no reply", so the head is asked about again on the next look; it is said once. A code host of contract 1.1 has no replies to read, so none are quoted and no re-review is asked.
 * @param query what the replies are asked of
 * @param query.ctx the pool
 * @param query.url the pull request's address
 * @param query.key the `url@head` the replies are for
 * @param query.since the time the replies must be newer than
 */
export async function repliesAfter(query: Readonly<{ ctx: PoolContext; url: string; key: string; since: number }>): Promise<readonly Reply[] | null> {
  const { ctx, url, since } = query;
  if (typeof ctx.codeHost.readReplies !== "function") {
    sayNoReplies(query, "the code host does not read replies");
    return null;
  }
  const login = await ownLoginFor(query);
  if (login === null) return null;
  return noteRepliesRead(query, await ctx.codeHost.readReplies(url, { since, authors: replyAuthorsOf(login) }));
}

async function ownLoginFor(query: Readonly<{ ctx: PoolContext; url: string; key: string }>): Promise<string | null> {
  const { ctx } = query;
  ctx.ownLogin.value ??= await ctx.codeHost.readOwnLogin();
  if (ctx.ownLogin.value === null) sayNoReplies(query, "the account the board acts as could not be read");
  return ctx.ownLogin.value;
}

function noteRepliesRead(query: Readonly<{ ctx: PoolContext; url: string; key: string }>, replies: readonly Reply[] | null): readonly Reply[] | null {
  if (replies === null) sayNoReplies(query, "its replies could not be read");
  else query.ctx.refusedHeads.delete(`${query.key}#replies`);
  return replies;
}

function sayNoReplies({ ctx, url, key }: Readonly<{ ctx: PoolContext; url: string; key: string }>, why: string): void {
  const unasked = `${key}#replies`;
  if (ctx.refusedHeads.has(unasked)) return;
  ctx.refusedHeads.add(unasked);
  log(`${url}: ${why}, so a reply to its review is not looked for; the next look asks again`);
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

/**
 * Starts a re-review of a head by the pool's one start path: the claim lets a re-review take a head whose verdict is posted.
 *
 * The changed Decisions lines are worked out again after the brief's read of the ticket (HEY-207), so those lines, the brief and the look this start records agree.
 *
 * @param on the pool `ctx`, its `reviewer`, and the pull request's `url` and `state`
 * @param answers what the brief tells the reviewer has answered its review
 */
export async function startRereview(on: ReviewedHead, answers: Answers): Promise<StartAnswer> {
  const { ctx, url, state } = on;
  const brief = await briefOf(ctx, url, state);
  const held = heldBy(ctx, url);
  return startBriefedRereview(on, rereviewBrief(brief, held, { ...answers, decided: decisionsChangeSince(decisionsLookOf(ctx, url, state), held) }));
}

/** Start a re-review of the head of `on`, its `ctx`, `reviewer`, `url` and `state`, with `brief`. */
export async function startBriefedRereview(on: ReviewedHead, brief: ReviewBrief): Promise<StartAnswer> {
  const { ctx, reviewer, url, state, fresh, standsIn } = on;
  const marks = { ...(fresh === undefined ? {} : { restarts: true as const }), ...(standsIn === undefined ? {} : { standsIn }) };
  const started = await startWith({ ctx, reviewer, url, state, kind: { recorded: ctx.reviewerRereviewed, droppedKey: rereviewKey, says: "to re-review", brief, adopts: false, body: bodyOf(state), counts: fresh?.counts ?? true, ...marks } });
  keepOwed(on, brief, started);
  if (standsIn !== undefined && fresh === undefined && started.label !== undefined) forgetAttempts(ctx, `${url}@${state.head}`);
  return started;
}

/** Forgets, in the pool `ctx`, the attempts made at the verdict of the head `key`: a reviewer started by hand or by the board in place of another counts its own (HEY-145). */
export function forgetAttempts(ctx: PoolContext, key: string): void {
  if (ctx.reviewerReposts.delete(key)) rememberReviewers(ctx);
}

/** Keep in `ctx` the `brief` of a re-review that `replaces` a retired reviewer of `url`, and is no cycle's `fresh` one, while the host has no room for it (`skipped`, HEY-143) or its claim cannot be made (a `refusal` with `unclaimed`, HEY-337), and forget it once the start for the head of `state` is started or refused for anything else. */
function keepOwed({ ctx, url, state, replaces, fresh }: ReviewedHead, brief: ReviewBrief, { skipped, refusal, unclaimed }: StartAnswer): void {
  const key = `${url}@${state.head}`;
  const unmade = refusal !== null && unclaimed !== undefined;
  if (skipped !== "fit" && skipped !== "paperwork" && !unmade) ctx.fit.owed.delete(key);
  else if (replaces === true && fresh === undefined) ctx.fit.owed.set(key, brief);
}

/** Whether `brief` tells a re-reviewer the same had answered the review as the start `look` is of was told. PURE. */
const isSameSummons = (brief: ReviewBrief, look: Look | undefined): boolean => JSON.stringify(brief.rereview) === JSON.stringify(look?.rereview);

/**
 * The re-review owed to the head of `on`, its `ctx`, `reviewer`, `url` and `state` (HEY-143), started if it now fits the host, or null when none is owed, a reviewer is live for the head, or its review no longer asks for one.
 * One briefed as the head's last start was is that re-review again (HEY-145), and keeps its look.
 */
async function owedRereview(on: ReviewedHead): Promise<StartAnswer | null> {
  const { ctx, reviewer, url, state } = on;
  const key = `${url}@${state.head}`;
  const brief = ctx.fit.owed.get(key);
  if (brief === undefined || await reviewer.live({ pr: url, head: state.head })) return null;
  const again = isSameSummons(brief, ctx.reviewerMemory.looks.get(key)) ? { standsIn: true as const } : {};
  if (canBeAnswered(reviewVerdict(state.reviews, state.head))) return startBriefedRereview({ ...on, replaces: true, ...again }, brief);
  ctx.fit.owed.delete(key);
  return null;
}

/**
 * Routes the run that holds a block it has no round left to answer to the cap round's deciding agent (A11-495), or hands it to a person (once) when the board does not watch it, instead of starting the reviewer (A11-235).
 * @param ctx the pool
 * @param held the run that holds the pull request
 * @param answered the line that says what answered the review
 */
function unreviewedAtCap(ctx: PoolContext, held: Entry, answered: string): void {
  if (held.handedBack !== undefined) return;
  log(`${held.ticket.key}: ${answered}; it has no round left`);
  update(ctx, (queue) => rereviewAtCap(queue, held.ticket.key, { answered, now: ctx.now() }));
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
async function rereviewable(query: Readonly<{ ctx: PoolContext; reviewer: ReviewerPort; url: string; state: ReviewState; look: Look | undefined }>): Promise<boolean> {
  const { ctx, reviewer, url, state, look } = query;
  const spent = look === undefined && ctx.reviewerRereviewed.has(`${url}@${state.head}`);
  return !spent && !stillBlockedAt(ctx, url, state) && (state.settled || await waitsOnlyForReview(ctx, url, state)) && !await reviewer.live({ pr: url, head: state.head });
}

/**
 * The lines of the plan's decisions that changed since `look` (A11-290): for a pull request a run holds, the decisions its plan records now, against the decisions the head's last start was briefed with. A planner that amends a decision of a stand-off changes them, and the
 * reviewer re-reviews bound by the amendment. Empty when no run holds the pull request, the look does not know the plan's decisions (one written before they were kept, or taken when the plan could not be read or had none), or the plan cannot be read now. A plan that cannot be read now, or records no decision now, is not a plan that was amended: a transient read failure must not summon the reviewer for a block nobody answered.
 * @param ctx the pool
 * @param look the head's last look, if any
 * @param held the run that holds the pull request, if one does
 */
function planChangeSince(ctx: PoolContext, look: Look | undefined, held: Entry | undefined): ReviewBodyLine[] {
  const before = look?.plan;
  if (before === undefined || held === undefined || !knowsPlan(before)) return [];
  const now = planDecisions(ctx, held.ticket.key);
  return now === null || isPlanUnreadable(now) ? [] : changedLines(before, now);
}

/** The commit the body of `review` says it is of (`Review of #N at <sha>`), or null. PURE. */
export const namedCommitOf = (review: Review | null): string | null => /Review of #\d+ at [`]?([0-9a-f]{7,40})\b/i.exec(review?.body ?? "")?.[1] ?? null;

/**
 * The look, in the pool `ctx`, that says which Decisions the review of the head of `state`, the pull request at `url`, was given (HEY-207): the head's own, else, for a head with none, the one of the commit the review's body names, which GitHub may tie to another commit than
 * the board started the reviewer for.
 */
export function decisionsLookOf(ctx: PoolContext, url: string, state: ReviewState): Look | undefined {
  const { looks } = ctx.reviewerMemory;
  const own = looks.get(`${url}@${state.head}`);
  const named = namedCommitOf(answerableReview(state.reviews, state.head));
  if (own !== undefined || named === null) return own;
  return [...looks].find(([key]) => key.startsWith(`${url}@${named}`))?.[1];
}

/**
 * The lines of the pull request body that changed since `look`, as the reviewer is told them (A11-235): the old lines that are gone and the new ones, in reading order, with the lines that are blank left out, so a
 * change of spacing is no answer. Empty when the head has no look (the body it was started with is not known), or the body reads as it did.
 * @param look the head's last look, if any
 * @param state the pull request's review state
 */
export function bodyChangeSince(look: Look | undefined, state: ReviewState): ReviewBodyLine[] {
  return look === undefined ? [] : changedLines(look.body, bodyOf(state));
}

/**
 * Whether the pull request body reads differently now, in `state`, from the one the head's last review was started with (HEY-363). A head with no look, whose body is not known, has not changed.
 * @param ctx the pool
 * @param url the pull request's address
 * @param state what the code host says of it
 */
export function bodyChangedSinceReview(ctx: PoolContext, url: string, state: ReviewState): boolean {
  const look = ctx.reviewerMemory.looks.get(`${url}@${state.head}`);
  return look !== undefined && bodyDigest(look.body) !== bodyDigest(bodyOf(state));
}

/**
 * Logs `line` once per `key`: the pool looks at the same pull request on every sweep.
 * @param ctx the pool
 * @param key the key the line is logged under
 * @param line the line to log
 */
export function sayOnce(ctx: PoolContext, key: string, line: string): void {
  if (ctx.refusedHeads.has(key)) return;
  ctx.refusedHeads.add(key);
  log(line);
}

/**
 * Runs `look` after the look under way at `url`, if there is one, and says whether it had to wait. A look reads the pull request, decides whether to start a reviewer and records the start, with reads between those steps, and the feedback sweep, the
 * sweep of every open pull request and the early start of green heads each make it on a timer of their own: two at once would both pass the guards (a head with no reviewer, a block no re-review answered yet) and start a reviewer each, the second closing the first's workspace.
 * A look that waited does not use the state its caller read before: it was read before the look it waited for.
 * @param ctx the pool
 * @param url the pull request's address
 * @param look the look to make, told whether it waited
 */
export function oneLookAtATime<T>(ctx: PoolContext, url: string, look: (waited: boolean) => Promise<T>): Promise<T> {
  const looking = LOOKING.get(ctx) ?? new Map<string, Promise<unknown>>();
  LOOKING.set(ctx, looking);
  const earlier = looking.get(url);
  const mine = (earlier === undefined ? look(false) : earlier.then(() => look(true), () => look(true)));
  looking.set(url, mine);
  const done = () => { if (looking.get(url) === mine) looking.delete(url); };
  mine.then(done, done);
  return mine;
}
