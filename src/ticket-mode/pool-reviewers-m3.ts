/**
 * Split out of `src/ticket-mode/pool-reviewers.ts` so every part stays within 500 lines (max-lines burndown, module 49 declarations).,Moved: Allowance, AnsweredBy, Answers, CLAIM_PROBLEM, FreshLook, LOOKING, NO_ROUND, ONE_ROUND, WORKER_AT_WORK, answeredHow, answeredWords, answersToKeptAsk, awaitsAnswer, closeAnsweredReviewer, decisionOwed, decisionsLookOf, decisionsSinceReview, editedSince, forgetMendedClaimProblems, isAnotherCycles, isAnswered, isSameSummons, keptAskAnswer, keptAskSince, keptForItsVerdict, leavesPaneIdle, namedCommitOf, noRestartFor, oneLookAtATime, owedRereview, owesAnswer, personAnsweredSince, pullReadOf, recordRereviewOf, recordReviewBeside, recordingReviews, rereviewBrief, rereviewFor, rereviewInPlace, rereviewOnAsk, restartRefusals, restartRefusalsOf, reviewerLooksAgain, sayClaimProblem, startAgain, startOnLookingAgain, startRereview, startedOf, unpostedVerdict. The reasoning each declaration carries moved with it.
 */
// @ts-check

import {
  answerableReview, earlierReviewWord, type Look, type Repost, reviewerLogin, type ReviewerPort,
  type ReviewState, newestReviewOn, mayBeAnswered, reviewPostedAt, reviewVerdict, reviewWordAt,
  standingBlock,
} from "./reviewer-port.ts";
import { log, messageOf, update } from "./pool-state.ts";
import { type Entry, type Queue } from "./queue/queue-entries-and-outcomes.ts";
import { roundsLeft } from "./queue/queue-transitions.ts";
import { type SeenReview } from "./outcomes/review-end.ts";
import {
  bodyAnswersBlock, countRereview, logRereview, mayRereview, mayRereviewDecision,
} from "./queue/queue-rereview.ts";
import { type PoolContext } from "./pool-context.ts";
import { type PullRead } from "./board-view/pull-review-state.ts";
import { hasDecisionsSection, unsupportedClaims } from "./ticket-decisions.ts";
import { refreshTicketText } from "./pool-held-text.ts";
import { decisionAskedOf, heldBy } from "./pool-standoff.ts";
import { unpostedRereviewOf } from "./pool-rereview-unposted.ts";
import type { Review } from "../plugins/contracts/code-host.ts";
import type {
  ReviewBodyLine, ReviewBrief, ReviewerRef, ReviewerReply,
} from "../plugins/contracts/reviewer.ts";
import {
  briefOf, recordReview, repliesToQuote, rereviewAgain, startBriefedRereview, startWith,
} from "./pool-reviewers-m1.ts";
import type { NoRestart, ReviewedHead, StartAnswer } from "./pool-reviewers-m1.ts";
import {
  HOW_ANSWERED, MAX_REPLIES_QUOTED, NOT_ON_PULL, VERDICT_RETRY_MS, bodyChangeSince,
  decisionsChangeSince, firstReviewKind, forgetPostedHead, planChangeSince, rereviewable,
  retryVerdict, reviewToAnswer, scheduleRetry, sessionAnswersSince, unreviewedAtCap,
  verdictGivenUp,
} from "./pool-reviewers-m2.ts";
import type { VerdictCycle } from "./pool-reviewers-m2.ts";

/** What has answered a review beside the pull request's replies: the lines of the description, of the ticket's Decisions and of the plan's that changed, and what the person's session answered. */
type AnsweredBy = Readonly<{ changed: readonly ReviewBodyLine[]; decided: readonly ReviewBodyLine[]; amended: readonly ReviewBodyLine[]; session: readonly ReviewerReply[] }>;

/** What answered a review, as a re-review's brief carries it: {@link AnsweredBy}, the pull request's replies, and whether the review was a request for a decision. */
type Answers = AnsweredBy & Readonly<{ replies: readonly ReviewerReply[]; askedDecision: boolean }>;

/** The reviews whose sessions are being read, by pool: a look that comes meanwhile does not read them again. */
const recordingReviews = new WeakMap<PoolContext, Set<string>>();

/** The prefix of the `refusedHeads` key under which a claim problem is said, by its reason (A11-172). A reason is not a `url@head`, so no head's key can clash with it. */
const CLAIM_PROBLEM = "claim:";

/** The looks under way, by pull request: a pull request is looked at by one sweep at a time (A11-356). */
const LOOKING = new WeakMap<PoolContext, Map<string, Promise<unknown>>>();

/**
 * The reviewer a look of the head of `on` has started by now: `first` when the look started one, and otherwise a re-review the head is owed or that the next
 * look asks for.
 */
export async function startedOf(on: ReviewedHead, first: StartAnswer | null): Promise<StartAnswer | null> {
  const { ctx, reviewer, url, state } = on;
  if (first !== null) return first;
  // The reply to a block asks for one more look at the same head, once the first reviewer has gone.
  return await owedRereview(on) ?? await rereviewFor(ctx, reviewer, url, state);
}

/**
 * The pool's read of the head of `on`, as the board shows it: the head's word, verdict and refusals, the carried approval, the unposted verdict line, and
 * what `found` carries from the look -- whether a reviewer is live, what was started, the took-over and unclaimed notes, and the dialog.
 */
export function pullReadOf(on: ReviewedHead, found: Readonly<{ reviewing: boolean; carried: boolean; started: StartAnswer | null; unposted: string | null; tookOver: string | undefined; unclaimed: PullRead["unclaimed"]; dialog: string | null }>): PullRead {
  const { ctx, url, state } = on;
  const head = state.head;
  const { reviewing, carried, started, unposted, tookOver, unclaimed, dialog } = found;
  const key = `${url}@${head}`;
  const rereviewed = reviewing && ctx.reviewerRereviewed.has(key) && mayBeAnswered(reviewVerdict(state.reviews, head));
  return {
    head, settled: state.settled, reviewing, verdict: reviewWordAt(state.reviews, head) ?? (carried ? "approved" : null),
    earlier: earlierReviewWord(state.reviews, head), refusal: started?.refusal ?? restartRefusalsOf(ctx).get(url) ?? null, unposted, ...(tookOver === undefined ? {} : { tookOver }), ...(unclaimed === undefined ? {} : { unclaimed }),
    ...(dialog === null ? {} : { dialog }), ...(rereviewed ? { rereview: true } : {}), ...decisionOwed(ctx, { url, state, reviewing }),
  };
}

/**
 * The decision a person owes on the head of `state`, as a part of the pool's read (HEY-82): the reviewer's `needs a decision` verdict ({@link decisionAskedOf}), until the ticket's Decisions have changed since the reviewer's last look, which is the
 * person's answer (for a verdict the door refused, a session's answer to the ask is one too, HEY-146), or a re-review has the question open. Nothing for a head with no such verdict. `ctx` is the pool, `url` the pull request, and `reviewing` whether a reviewer is live for the head of `state`.
 */
function decisionOwed(ctx: PoolContext, { url, state, reviewing }: Readonly<{ url: string; state: ReviewState; reviewing: boolean }>): Readonly<{ decision?: string }> {
  const key = `${url}@${state.head}`;
  const asked = decisionAskedOf(ctx, url, state);
  const askedAgain = reviewing && ctx.reviewerRereviewed.has(key);
  if (asked === null || askedAgain) return {};
  const look = ctx.reviewerMemory.looks.get(key);
  const answer = look?.asked === asked ? keptAskAnswer(ctx, url, look) : { decided: decisionsChangeSince(look, heldBy(ctx, url)), session: [] };
  return isAnswered(answer) ? {} : { decision: asked };
}

/** What a retry of the first review of the head `key` of `url`, in the pool `ctx`, tells its fresh reviewer: what answered the ask the door refused for that head, as an answer to a block, or undefined when nothing has (HEY-146). */
export function answersToKeptAsk(ctx: PoolContext, url: string, key: string): Answers | undefined {
  const answer = keptAskAnswer(ctx, url, ctx.reviewerMemory.looks.get(key));
  return isAnswered(answer) ? { ...answer, changed: [], amended: [], replies: [], askedDecision: false } : undefined;
}

/** Whether the record `repost` belongs to a cycle other than `cycle`, or to one that is over (`cycle` null). PURE. */
export const isAnotherCycles = (repost: Repost | undefined, cycle: VerdictCycle | null): boolean => cycle === null || repost?.since !== cycle.since;

/** What a fresh re-review answers while the run's worker is working: it waits (A11-274), so the reviewer never reads a description the worker is still editing. */
export const WORKER_AT_WORK: StartAnswer = { refusal: null, tookOver: null, skipped: "working" };

/** The re-review of the head of `on` again: with what had `answered` the review when the look kept it, else as one asked for by hand. */
export const rereviewInPlace = (on: ReviewedHead, answered: ReviewBrief["rereview"]): Promise<StartAnswer> => (answered === undefined ? rereviewOnAsk(on) : rereviewAgain(on, answered));

/** Whether the answer of a fresh start leaves the ended reviewer's pane with nothing more asked of it: it would hold the host's room, and keep a re-review of a new answer from starting. PURE. */
export const leavesPaneIdle = ({ refusal, skipped }: StartAnswer): boolean => refusal !== null || skipped === "working" || skipped === "fit";

/**
 * A reviewer that ended without a review at its head on its pull request (A11-83): the verdict file it wrote is posted again through the door, and a
 * reviewer that ended with no file is prompted once. Every attempt is remembered per head (`reviewerReposts`), and `MAX_REPOST_ATTEMPTS` is the most
 * there are: past them, and when the door refuses a repost for good, the pool `ctx` gives up on this `cycle` and schedules a fresh one ({@link VERDICT_RETRY_MS}, A11-485), and the run says both. Returns that line, or null while there is
 * nothing to say: the reviewer is still working, or an attempt is still to come. Nothing is attempted while the reviewer is working.
 */
export async function unpostedVerdict(ctx: PoolContext, cycle: VerdictCycle): Promise<string | null> {
  const { url, state } = cycle;
  const key = `${url}@${state.head}`;
  const repost = ctx.reviewerReposts.get(key);
  if (repost?.retryAt !== undefined) return retryVerdict(ctx, cycle, { reason: repost.reason ?? NOT_ON_PULL, retryAt: repost.retryAt });
  const reason = await verdictGivenUp(ctx, cycle);
  if (reason === null || awaitsAnswer(ctx, url, key) || cycle.handedOver()) return null;
  const personAnswered = ctx.reviewerMemory.looks.get(key)?.asked !== undefined;
  return scheduleRetry(ctx, url, key, { reason, wait: personAnswered ? 0 : VERDICT_RETRY_MS });
}

/**
 * Starts a new reviewer for a head whose reviewer has ended; `counts` says whether herdr's refusal of it counts toward the head's refusal note (A11-241). It does not adopt a pane herdr still lists for the head: that is the reviewer that ended, and the port closes it before it starts the new one. The memory is written by the start.
 * It is the one path of every fresh start (A11-459, A11-485 and A11-496), and it LOOKS AGAIN FIRST (A11-519): a start closes the reviewer before it, so one that was still working, or whose review landed after the sweep read the pull request, would be cut
 * off and paid for twice. It answers `skipped` with the reason, and starts nothing, when {@link noRestartFor} finds one, or when `stillOwed`, a caller's own last look, says the head is owed none (`file`). The brief is made before that look, since it reads the tracker (HEY-207) and a review can land during a slow read.
 * `ctx` is the pool, `port` the reviewer, and `url` and `state` the pull request at the head. `stuck` replaces a reviewer stopped on a dialog it cannot answer (A11-496), which the port reads as working, since it has not exited.
 * `rereview` is what the reviewer before it was told had answered a review (HEY-250), which this one is told again. `answers` is what a person answered to the ask the door refused for this head (HEY-146): the fresh reviewer is then briefed as a block's re-review, with it, though its start stays a first review's. They are read before the start, which records a look that drops the ask.
 */
export async function startAgain(ctx: PoolContext, port: ReviewerPort, url: string, state: ReviewState, { counts, stillOwed, stuck, answers, rereview }: Readonly<{ counts: boolean; stillOwed?: () => boolean; stuck?: true; answers?: Answers; rereview?: ReviewBrief["rereview"] }>): Promise<StartAnswer> {
  const posted = (reviews: ReviewState["reviews"]): boolean => reviewPostedAt(reviews, state.head);
  const first = await firstReviewKind(ctx, url, state);
  return startOnLookingAgain({ ctx, reviewer: port, url, state }, { posted, stillOwed, stuck }, async () => {
    const briefed = rereview === undefined ? first.brief : { ...first.brief, rereview };
    const brief = answers === undefined ? briefed : rereviewBrief(first.brief, heldBy(ctx, url), { ...answers, decided: decisionsChangeSince(ctx.reviewerMemory.looks.get(`${url}@${state.head}`), heldBy(ctx, url)) });
    return startWith(ctx, port, url, state.head, { ...first, brief, adopts: false, counts, restarts: true });
  });
}

/** What a fresh start looks again at: whether the verdict it is for is `posted` among the reviews there, the caller's own last look (`stillOwed`), and whether the reviewer it replaces is `stuck` on a dialog. */
type FreshLook = Readonly<{ posted: (reviews: ReviewState["reviews"]) => boolean; stillOwed?: () => boolean; stuck?: true }>;

/** The refusal of a fresh restart, by pool and pull request, for the look that made it: its `PullRead` carries it as a first start's, so a checkout that fails on a restart is seen too (HEY-262). */
const restartRefusals = new WeakMap<PoolContext, Map<string, string>>();

/** Makes the `start` of a fresh reviewer for the head of `on`, unless {@link noRestartFor} or the caller's last look says the head is owed none now, which is answered as `skipped`. */
export async function startOnLookingAgain({ ctx, reviewer, url, state }: ReviewedHead, { posted, stillOwed, stuck }: FreshLook, start: () => Promise<StartAnswer>): Promise<StartAnswer> {
  const skipped = await noRestartFor(ctx, reviewer, { ref: { pr: url, head: state.head }, posted, stuck }) ?? (stillOwed?.() === false ? "file" : null);
  if (skipped === "posted") forgetPostedHead(ctx, url, state.head);
  if (skipped !== null) return { refusal: null, tookOver: null, skipped };
  const started = await start();
  if (started.refusal !== null) restartRefusalsOf(ctx).set(url, started.refusal);
  return started;
}

export const restartRefusalsOf = (ctx: PoolContext): Map<string, string> => {
  const held = restartRefusals.get(ctx) ?? new Map<string, string>();
  restartRefusals.set(ctx, held);
  return held;
};

/**
 * Why a fresh reviewer for `ref` (its pull request and head) is not to start now, or null when it is (A11-519): in this order, the `port`'s reviewer is working again, or the pull request read afresh through the pool `ctx` (never the
 * sweep's shared read, A11-365) cannot be read, has moved to another head (which gets its own first review), or has the verdict `posted` there. A reviewer `stuck` on a dialog is not asked whether it works (A11-496). It changes nothing.
 */
async function noRestartFor(ctx: PoolContext, port: ReviewerPort, { ref, posted, stuck }: Readonly<{ ref: ReviewerRef; posted: FreshLook["posted"]; stuck?: true }>): Promise<NoRestart | null> {
  if (stuck === undefined && await port.settled(ref) === "working") return "working";
  const fresh = await ctx.codeHost.readReviewState(ref.pr, { fresh: true });
  if (fresh === null) return "unread";
  if (fresh.head !== ref.head) return "moved";
  return posted(fresh.reviews) ? "posted" : null;
}

/** How a re-review of a run's head stands to the round cap: whether the run may be asked, whether a spent cap stops it, and what the run keeps of a started one (HEY-100). */
type Allowance = Readonly<{ admits: (entry: Entry) => boolean; stopsAt: (entry: Entry) => boolean; record: (queue: Queue, key: string, event: Readonly<{ now: number; answered: string }>) => Queue }>;

/** A re-review that is one of the run's rounds: any but the one a person's answer summons. */
const ONE_ROUND: Allowance = { admits: (entry) => mayRereview(entry), stopsAt: (entry) => !roundsLeft(entry), record: (queue, key, { now, answered }) => countRereview(queue, key, now, answered) };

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
async function rereviewFor(ctx: PoolContext, reviewer: ReviewerPort, url: string, state: ReviewState): Promise<StartAnswer | null> {
  const { head } = state;
  const look = ctx.reviewerMemory.looks.get(`${url}@${head}`);
  const { block, answered } = reviewToAnswer(look, state);
  if (answered === null || !await rereviewable(ctx, reviewer, url, state, look)) return null;
  const on = { ctx, reviewer, url, state };
  const held = heldBy(ctx, url);
  const owed = owesAnswer(look, block);
  const fromPerson = personAnsweredSince(on, held, { answered, look, block });
  const allowance = owed && isAnswered(fromPerson) ? NO_ROUND : ONE_ROUND;
  if (held !== undefined && !allowance.admits(held)) return null;
  const answeredBy = { ...fromPerson, ...editedSince(on, held, { answered, look }) };
  const replies = await repliesToQuote(on, Math.max(answered.at, look?.at ?? 0));
  if (replies === null) return null;
  const unanswered = [replies, answeredBy.changed, answeredBy.decided, answeredBy.amended, answeredBy.session].every((answer) => answer.length === 0);
  if (unanswered || (await ctx.codeHost.readPullState(url)) !== "OPEN") return null;
  const answer = { how: answeredHow(answeredBy), what: owed ? "request for a decision" : "block" };
  if (held !== undefined && allowance.stopsAt(held)) {
    unreviewedAtCap(ctx, held, answeredWords(url, head, answer));
    return null;
  }
  const started = await startRereview(on, { ...answeredBy, replies, askedDecision: block === null });
  recordRereviewOf(ctx, { held, allowance, answer, started });
  return started;
}

/** What answered a review (`answeredBy`), in the words a hand-back and a round's log use: each part that holds something, or none of them (a reply). */
const answeredHow = (answeredBy: AnsweredBy): string => HOW_ANSWERED.filter(([part]) => answeredBy[part].length > 0).map(([, words]) => words).join(" and ") || "in a reply";

/** How the run's hand-back names the review of `url` at `head` it did not re-review: `what` it was (a block, or a request for a decision), and `how` it was answered ("by editing the description", "in a reply"). */
const answeredWords = (url: string, head: string, { what, how }: Readonly<{ what: string; how: string }>): string => `${reviewerLogin()}'s ${what} on ${url} at ${head.slice(0, 8)} was answered ${how}, and the board does not review it again`;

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
 * The re-review of a head with a review to answer, started because a person asked for it by hand (HEY-100, a request for a decision) or because a restart took its re-reviewer's pane (HEY-141, a block too): it waits for nothing new, and counts
 * no round. It quotes what has answered the review since it was posted, and goes on without the replies when they cannot be read, since the reviewer reads the pull request itself. THROWS for a head with no review to answer.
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
  const answeredBy = { ...personAnsweredSince(on, held, { answered, look, block, sessionSince: answered.at }), ...editedSince(on, held, { answered, look }) };
  const replies = await repliesToQuote(on, answered.at) ?? [];
  return startRereview({ ...on, replaces: true }, { ...answeredBy, replies, askedDecision: block === null });
}

/**
 * What a person has answered a review with since the head's last look: the ticket's Decisions, and, for a request for a decision only (posted, or refused by the door and kept, HEY-146), what their session answered, which must be newer than `sessionSince` (by default the review and the look both).
 *
 * @param on the pull request at the head, in the pool `ctx`
 * @param held the run that holds the pull request, if one does
 * @param against the review `answered`, the head's `look`, the `block` that stands at the head (null when none does, and the review is then a request for a decision), and `sessionSince`, the time of a posted request's answer
 */
function personAnsweredSince(on: ReviewedHead, held: Entry | undefined, against: Readonly<{ answered: Review; look: Look | undefined; block: Review | null; sessionSince?: number }>): Pick<AnsweredBy, "decided" | "session"> {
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
function editedSince(on: ReviewedHead, held: Entry | undefined, against: Readonly<{ answered: Review; look: Look | undefined }>): Pick<AnsweredBy, "changed" | "amended"> {
  const { ctx, state } = on;
  const { answered, look } = against;
  return { changed: bodyAnswersBlock(held, answered, bodyChangeSince(look, state)), amended: planChangeSince(ctx, look, held) };
}

/**
 * Starts a re-review of a head by the pool's one start path: the claim lets a re-review take a head whose verdict is posted.
 *
 * The changed Decisions lines are worked out again after the brief's read of the ticket (HEY-207), so those lines, the brief and the look this start records agree.
 *
 * @param on the pool `ctx`, its `reviewer`, and the pull request's `url` and `state`
 * @param answers what the brief tells the reviewer has answered its review
 */
async function startRereview(on: ReviewedHead, answers: Answers): Promise<StartAnswer> {
  const { ctx, url, state } = on;
  const brief = await briefOf(ctx, url, state);
  const held = heldBy(ctx, url);
  return startBriefedRereview(on, rereviewBrief(brief, held, { ...answers, decided: decisionsChangeSince(decisionsLookOf(ctx, url, state), held) }));
}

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
  if (mayBeAnswered(reviewVerdict(state.reviews, state.head))) return startBriefedRereview({ ...on, replaces: true, ...again }, brief);
  ctx.fit.owed.delete(key);
  return null;
}

/** Whether `brief` tells a re-reviewer the same had answered the review as the start `look` is of was told. PURE. */
const isSameSummons = (brief: ReviewBrief, look: Look | undefined): boolean => JSON.stringify(brief.rereview) === JSON.stringify(look?.rereview);

/**
 * The brief of a re-review (A11-156, A11-235, A11-250): the ticket's brief, and what answered the review. A reply or a new description line that claims a person decided something is `unsupported` unless it links the
 * ticket, and a ticket that states no decisions supports none (`ticketUrl` null); what the person's session answered (`session`) is the board's own record, and is never one. Only the replies the brief quotes are checked, so a long thread cannot make the prompt too long to start. `askedDecision` says the review answered was the reviewer's `needs a decision` comment and no block (HEY-82).
 * `brief` is the ticket's, `held` the run that holds the pull request, and `replies`, `changed`, `decided` and `amended` what answered the review.
 */
function rereviewBrief(brief: ReviewBrief, held: Entry | undefined, { replies, changed, decided, amended, session, askedDecision }: Answers): ReviewBrief {
  const ticketUrl = held !== undefined && hasDecisionsSection(held.ticket.description) ? held.ticket.url : null;
  const quoted = [...replies, ...session].slice(-MAX_REPLIES_QUOTED);
  const claimed = [...quoted.filter((reply) => !session.includes(reply)).map(({ text }) => text), ...changed.filter(({ kind }) => kind === "added").map(({ text }) => text)];
  const unsupported = unsupportedClaims(claimed, ticketUrl);
  return { ...brief, rereview: { replies: quoted, ...(changed.length === 0 ? {} : { body: changed }), ...(decided.length === 0 ? {} : { decisions: decided }), ...(amended.length === 0 ? {} : { planDecisions: amended }), ...(unsupported.length === 0 ? {} : { unsupported }), ...(askedDecision ? { askedDecision } : {}) } };
}

/**
 * Whether the ticket's Decisions changed since the reviewer of the head of `state`, the pull request at `url` in the pool `ctx`, was last briefed (HEY-207), the ticket read from the tracker first: `unknown` when no look says which it was given and the ticket states some, so
 * the change cannot be told.
 */
export async function decisionsSinceReview(ctx: PoolContext, url: string, state: ReviewState): Promise<"changed" | "unchanged" | "unknown"> {
  const holder = heldBy(ctx, url);
  if (holder === undefined) return "unchanged";
  await refreshTicketText(ctx, holder.ticket.key);
  const held = heldBy(ctx, url);
  const look = decisionsLookOf(ctx, url, state);
  if (look?.decisions === undefined) return hasDecisionsSection(held?.ticket.description) ? "unknown" : "unchanged";
  return decisionsChangeSince(look, held).length > 0 ? "changed" : "unchanged";
}

/**
 * Whether the reviewer has something new to look at for the block at the head of `state`, or is looking (A11-235, A11-250): the description or the ticket's Decisions read differently from its last look, or a re-review is under way. `ctx` is the pool and
 * `url` the pull request.
 */
export function reviewerLooksAgain(ctx: PoolContext, url: string, state: ReviewState): boolean {
  const look = ctx.reviewerMemory.looks.get(`${url}@${state.head}`);
  const read = ctx.pullReads.get(url);
  return (read?.rereview === true && read.head === state.head) || bodyChangeSince(look, state).length > 0 || decisionsChangeSince(decisionsLookOf(ctx, url, state), heldBy(ctx, url)).length > 0;
}

/**
 * The look, in the pool `ctx`, that says which Decisions the review of the head of `state`, the pull request at `url`, was given (HEY-207): the head's own, else, for a head with none, the one of the commit the review's body names, which GitHub may tie to another commit than
 * the board started the reviewer for.
 */
function decisionsLookOf(ctx: PoolContext, url: string, state: ReviewState): Look | undefined {
  const { looks } = ctx.reviewerMemory;
  const own = looks.get(`${url}@${state.head}`);
  const named = namedCommitOf(answerableReview(state.reviews, state.head));
  if (own !== undefined || named === null) return own;
  return [...looks].find(([key]) => key.startsWith(`${url}@${named}`))?.[1];
}

/** The commit the body of `review` says it is of (`Review of #N at <sha>`), or null. PURE. */
export const namedCommitOf = (review: Review | null): string | null => /Review of #\d+ at [`]?([0-9a-f]{7,40})\b/i.exec(review?.body ?? "")?.[1] ?? null;

/**
 * Once its verdict is posted, the reviewer for this head closes: its workspace goes, and its checkout stays (`close`). One still working is kept
 * in `closing`, which `releaseReviewers` asks again: a not-convinced verdict starts a round, and no watch reads this run until it ends.
 * A re-review's reviewer is the exception (A11-156): the block that stands at its head is the one it answers, so it closes once it has posted its own review, or has ended its turn. One that ended its turn owing its verdict
 * is kept until a retry is scheduled for it (HEY-145), so the look that prompts it does not close it.
 */
export async function closeAnsweredReviewer(ctx: PoolContext, reviewer: ReviewerPort, url: string, state: ReviewState): Promise<void> {
  const { closing, reviewerRereviewed } = ctx;
  const { head } = state;
  const ref = { pr: url, head };
  const key = `${url}@${head}`;
  const verdict = reviewVerdict(state.reviews, head);
  const awaitingOwn = reviewerRereviewed.has(key) && mayBeAnswered(verdict) && (await reviewer.settled(ref) === "working" || keptForItsVerdict({ ctx, reviewer, url, state }));
  if (verdict !== null && !awaitingOwn) recordReviewBeside(ctx, { pr: url, head, verdict, posted: newestReviewOn(state.reviews, head)?.at ?? ctx.now() });
  if (verdict === null || awaitingOwn || !await reviewer.live(ref)) return;
  const answer = await reviewer.close(ref);
  if ("refusal" in answer) {
    log(answer.refusal);
    closing.delete(key);
  } else if (answer.state === "busy") closing.set(key, ref);
  else closing.delete(key);
}

/** Whether the ended re-reviewer of the head of `on` is still to be asked for its verdict (HEY-145): it owes one, and no retry, which would replace it, is scheduled. */
function keptForItsVerdict(on: ReviewedHead): boolean {
  const { ctx, url, state } = on;
  const key = `${url}@${state.head}`;
  const owed = unpostedRereviewOf(on);
  if (owed === null || ctx.reviewerReposts.get(key)?.retryAt !== undefined) return false;
  return !awaitsAnswer(ctx, url, key) && !owed.handedOver();
}

/** Whether the head `key` of `url`, in the pool `ctx`, waits on a person's answer to a verdict the door would not post (HEY-82): posting it again, or starting another reviewer, would only ask the same until the ticket's Decisions change or the session answers the ask (HEY-146). */
export function awaitsAnswer(ctx: PoolContext, url: string, key: string): boolean {
  const look = ctx.reviewerMemory.looks.get(key);
  return look?.asked !== undefined && !isAnswered(keptAskAnswer(ctx, url, look));
}

/** Whether `answer` holds anything a person answered. PURE. */
const isAnswered = (answer: Pick<AnsweredBy, "decided" | "session">): boolean => answer.decided.length > 0 || answer.session.length > 0;

/**
 * What a person has answered the verdict the door would not post, kept on `look` (HEY-146), the same two ways as a posted one: a change to the ticket's Decisions since the look, and an answer of the run's batch from its session, newer than the ask (`keptAskSince`).
 * Nothing for a look with no kept ask, and the answers file is not read for one. `url` is the pull request, in the pool `ctx`.
 */
function keptAskAnswer(ctx: PoolContext, url: string, look: Look | undefined): Pick<AnsweredBy, "decided" | "session"> {
  const since = keptAskSince(look);
  if (since === undefined) return { decided: [], session: [] };
  const held = heldBy(ctx, url);
  return { decided: decisionsChangeSince(look, held), session: held === undefined ? [] : sessionAnswersSince(ctx, held, since) };
}

/** The time a session's answer must follow to answer the ask kept on `look`: when it was kept, or, for a look kept before that was recorded, when the look began; undefined for a look with no kept ask. PURE. */
const keptAskSince = (look: Look | undefined): number | undefined => (look?.asked === undefined ? undefined : look.askedAt ?? look.at);

/**
 * {@link recordReview}, not waited for: the reviewer's sessions are read from disk, and the look that saw the verdict goes on to close the reviewer meanwhile. One review is read once at a time.
 */
function recordReviewBeside(ctx: PoolContext, seen: SeenReview): void {
  const busy = recordingReviews.get(ctx) ?? new Set<string>();
  recordingReviews.set(ctx, busy);
  const key = `${seen.pr}@${seen.head}@${seen.posted}`;
  if (busy.has(key)) return;
  busy.add(key);
  void recordReview(ctx, seen)
    .catch((err: unknown) => log(`${seen.pr}: the reviewer's tokens for its review at ${seen.head.slice(0, 8)} could not be recorded (${messageOf(err)})`))
    .finally(() => busy.delete(key));
}

/** Says a claim that could not be written once per distinct reason, not once per pull request (A11-172): the pull request's own refusal line is its own, and this is the one line for the cause. */
export function sayClaimProblem(ctx: PoolContext, { reason, started }: NonNullable<PullRead["unclaimed"]>): void {
  const said = `${CLAIM_PROBLEM}${reason}`;
  if (ctx.refusedHeads.has(said)) return;
  ctx.refusedHeads.add(said);
  log(started ? `reviews start without a claim on GitHub, because no other instance is seen: ${reason}` : `reviews cannot be claimed on GitHub: ${reason}`);
}

/**
 * Runs `look` after the look under way at `url`, if there is one, and says whether it had to wait. A look reads the pull request, decides whether to start a reviewer and records the start, with reads between those steps, and the feedback sweep, the
 * sweep of every open pull request and the early start of green heads each make it on a timer of their own: two at once would both pass the guards (a head with no reviewer, a block no re-review answered yet) and start a reviewer each, the second closing the first's workspace.
 * A look that waited does not use the state its caller read before: it was read before the look it waited for.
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

/** Forgets the claim problems no pull request has any more, so one that comes back is said again (A11-172). */
export function forgetMendedClaimProblems(ctx: PoolContext): void {
  const standing = new Set([...ctx.pullReads.values()].flatMap(({ unclaimed }) => (unclaimed === undefined ? [] : [`${CLAIM_PROBLEM}${unclaimed.reason}`])));
  for (const key of [...ctx.refusedHeads]) if (key.startsWith(CLAIM_PROBLEM) && !standing.has(key)) ctx.refusedHeads.delete(key);
}
