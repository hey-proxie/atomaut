// @ts-check
/** What a look leaves on the pool's read of a pull request, and says of it. */
import type { PullRead } from "../../board-view/pull-reviews/pull-review-state.types.ts";
import { decisionsOf } from "../../decisions/ticket-decisions.ts";
import { missList } from "../../paperwork/list.ts";
import type { PoolContext } from "../../pool/pool-context.types.ts";
import { log } from "../../pool/pool-state.ts";
import { decisionAskedOf } from "../../pool/standoff/pool-standoff/decision-asked.ts";
import { heldBy } from "../../pool/standoff/pool-standoff/rereview-record.ts";
import { REVIEW_BLOCKED_PREFIX } from "../../review-blocks/block.ts";
import type { ReviewState } from "../../reviewer-port/reviewer-port.ts";
import { canBeAnswered, earlierReviewWord, reviewVerdict, reviewWordAt } from "../../reviewer-port/reviewer-port.ts";
import { judgeQuestion, owedPartOf } from "../pool-answered-question.ts";
import { rerunCoveredRefusal } from "../pool-approval-coverage.ts";
import type { LookStarts } from "../reviewer-look.types.ts";
import { restartRefusalsOf } from "../reviewer-start-attempts.ts";
import type { ReviewedHead, StartAnswer } from "../reviewer-start-attempts.types.ts";
import { rememberReviewers } from "../reviewer-start-attempts/memory-file.ts";
import type { ClockLook, DecisionPart, PullFound, ReviewingAt } from "./pull-read.types.ts";
import { showStartRefusals } from "./refusal-card.ts";
import { noteRefusal } from "./standing-refusal.ts";
import { dialogOf } from "./stuck-dialog.ts";

/** The prefix of the `refusedHeads` key under which a claim problem is said, by its reason (A11-172). A reason is not a `url@head`, so no head's key can clash with it. */
export const CLAIM_PROBLEM = "claim:";

export async function settleLook(on: ReviewedHead, { carried, posted, unposted, started }: LookStarts): Promise<void> {
  const { ctx: context, reviewer, url, state } = on;
  const tookOver = tookOverOf(started, context.pullReads.get(url), state.head);
  const ref = { pr: url, head: state.head };
  const reviewing = await reviewer.live(ref);
  const unclaimed = unclaimedNoteOf(started, reviewing ? context.reviewerMemory.unclaimed.get(`${url}@${state.head}`) : undefined);
  const dialog = await dialogOf(on, { reviewing, posted });
  keepFirstDecisions(context, url, state);
  const read = await pullReadOf(on, { reviewing, carried, started, unposted, tookOver, unclaimed, dialog });
  context.pullReads.set(url, read);
  await sayOfLook(on, unclaimed);
}

async function sayOfLook({ ctx: context, url, state }: ReviewedHead, unclaimed: PullRead["unclaimed"]): Promise<void> {
  if (unclaimed !== undefined) sayClaimProblem(context, unclaimed);
  showStartRefusals(context, url);
  await rerunCoveredRefusal(context, url, state);
}

/**
 * The pool's read of the head of `on`, as the board shows it: the head's word, verdict and refusals, the carried approval, the unposted verdict line, and
 * what `found` carries from the look -- whether a reviewer is live, what was started, the took-over and unclaimed notes, and the dialog.
 */
async function pullReadOf(on: ReviewedHead, found: PullFound): Promise<PullRead> {
  const { ctx: context, url, state } = on;
  const { head } = state;
  const { reviewing, carried, started, unposted, tookOver, unclaimed, dialog } = found;
  const word = reviewWordAt(state.reviews, head) ?? (carried ? "approved" : null);
  const refused = keepRefusalClock(on, { started, isReviewedOrReviewing: reviewing || word !== null });
  return {
    head, settled: state.settled, reviewing, verdict: word,
    ...whyUnreviewed(on, refused), unposted, ...(tookOver !== undefined && { tookOver }), ...(unclaimed !== undefined && { unclaimed }),
    ...(dialog !== null && { dialog }), ...(isBeingRereviewed(context, { url, state, reviewing }) && { rereview: true }), ...(await decisionOwed(context, { url, state, reviewing })) };
}

/** Whether the reviewer of the pool `context`, live or not as `at` says, is looking again at a review of the head of `at` that can be answered. */
function isBeingRereviewed(context: PoolContext, at: ReviewingAt): boolean {
  const { url, state, reviewing } = at;
  return reviewing && context.reviewerRereviewed.has(`${url}@${state.head}`) && canBeAnswered(reviewVerdict(state.reviews, state.head));
}

/**
 * What the start of the reviewer of the head of `on` is refused with, if anything, noted on the refusal clock. A start that waits for room, or for paperwork, neither refused nor went ahead, so it says nothing of a refusal that stands.
 * @param on the reviewed head, in the pool
 * @param found the start this look made, and whether the head has its verdict or a live reviewer
 */
function keepRefusalClock(on: ReviewedHead, found: ClockLook): string | null {
  const { ctx: context, url, state } = on;
  const { started, isReviewedOrReviewing } = found;
  const refusal = started?.refusal ?? restartRefusalsOf(context).get(url) ?? null;
  if (started?.skipped === undefined) noteRefusal(context, { url, head: state.head }, { refusal, isOver: isReviewedOrReviewing || started !== null });
  return refusal;
}

/** Why the head of `on` has no review yet, as a part of the pool's read: the start that was `refused`, or the block its reviewer reported (HEY-275), said in place of a review an earlier commit had, since nothing is about to review it. */
function whyUnreviewed(on: ReviewedHead, refused: string | null): Pick<PullRead, "earlier" | "refusal"> {
  const { ctx: context, url, state } = on;
  const blocked = context.reviewerReposts.get(`${url}@${state.head}`)?.blocked;
  if (blocked === undefined) return { earlier: earlierReviewWord(state.reviews, state.head), refusal: refused };
  return { earlier: null, refusal: refused ?? (blocked.misses === undefined ? `${REVIEW_BLOCKED_PREFIX}${blocked.reason}` : `no reviewer started: ${missList(url, blocked.misses)}`) };
}

/**
 * The decision asked over the head of `state`, as a part of the pool's read (HEY-82): the reviewer's `needs a decision` verdict ({@link decisionAskedOf}), and what a person owes on it now ({@link judgeQuestion}, HEY-466). Nothing for a head with no such verdict.
 * `context` is the pool, `url` the pull request, and `reviewing` whether a reviewer is live for the head of `state`.
 */
async function decisionOwed(context: PoolContext, { url, state, reviewing }: ReviewingAt): Promise<DecisionPart> {
  const question = decisionAskedOf(context, url, state);
  if (question === null) return {};
  const isLive = reviewing && context.reviewerRereviewed.has(`${url}@${state.head}`);
  const standing = await judgeQuestion(context, { url, head: state.head, question, isLive });
  return { question, ...owedPartOf(question, standing) };
}

/**
 * A look taken while no run held the pull request knows no Decisions to tell a person's answer from (HEY-82): when the head of `state` has a decision asked over it, its look, in the pool `context`, takes them as the ticket of the run that now holds `url`
 * first reads.
 */
function keepFirstDecisions(context: PoolContext, url: string, state: ReviewState): void {
  const key = `${url}@${state.head}`;
  const look = context.reviewerMemory.looks.get(key);
  if (look === undefined || look.decisions !== undefined) return;
  const held = heldBy(context, url);
  if (held === undefined || decisionAskedOf(context, url, state) === null) return;

  context.reviewerMemory.looks.set(key, { ...look, decisions: decisionsOf(held.ticket.description) ?? "" });
  rememberReviewers(context);
}

/**
 * The takeover the board keeps for a head (A11-149): the one this start made, else the one an earlier sweep made on the same head. The sweeps that follow find
 * the reviewer running and start nothing, so the note is kept until the head changes.
 * @param started the start made at this look, or null when none was made
 * @param kept the board's last read of the pull request, if any
 * @param head the head the look is for
 */
function tookOverOf(started: StartAnswer | null, kept: PullRead | undefined, head: string): string | undefined {
  if (started?.tookOver) return started.tookOver;
  return kept?.head === head ? kept.tookOver : undefined;
}

/**
 * What the board keeps of a head's claim that could not be written (A11-172): this start's, else, while a reviewer runs that started without a claim, the reason the pool remembers for it (so a restart, and a start
 * `ticket:review` made, are said too). A refused start is tried again on the next sweep, so it is not kept.
 * @param started the start made at this look, or null when none was made
 * @param rememberedWhileReviewing the reason the pool remembers for a reviewer running without a claim, if any
 */
function unclaimedNoteOf(started: StartAnswer | null, rememberedWhileReviewing: string | undefined): PullRead["unclaimed"] {
  if (started?.unclaimed !== undefined) return { reason: started.unclaimed, started: started.refusal === null };
  return started === null && rememberedWhileReviewing !== undefined ? { reason: rememberedWhileReviewing, started: true } : undefined;
}

/**
 * Says a claim that could not be written once per distinct reason, not once per pull request (A11-172): the pull request's own refusal line is its own, and this is the one line for the cause.
 * @param context the pool
 * @param unclaimed the claim problem the pull request reads
 * @param unclaimed.reason why the claim could not be written
 * @param unclaimed.started whether the reviewer started without a claim all the same
 */
function sayClaimProblem(context: PoolContext, { reason, started }: NonNullable<PullRead["unclaimed"]>): void {
  const said = `${CLAIM_PROBLEM}${reason}`;
  if (context.refusedHeads.has(said)) return;
  context.refusedHeads.add(said);
  log(started ? `reviews start without a claim on GitHub, because no other instance is seen: ${reason}` : `reviews cannot be claimed on GitHub: ${reason}`);
}
