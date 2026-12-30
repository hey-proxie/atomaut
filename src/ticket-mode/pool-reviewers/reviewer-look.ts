/**
 * One look at a pull request and its reviewer: reads the head, records what the pool saw, starts or closes the reviewer, and says what the pool still owes it.
 */
import type { ReviewerDialog, ReviewerRef } from "../../plugins/contracts/reviewer.types.ts";
import type { Verdict } from "../../review/review-verdict.types.ts";
import { pullLabel } from "../board-view/pull-label.ts";
import type { PullRead } from "../board-view/pull-review-state.types.ts";
import { pullsOf } from "../board-view/view-types-and-filters.ts";
import { decisionsOf } from "../decisions/ticket-decisions.ts";
import { isReviewHeld } from "../merge-holds/on-purpose.ts";
import { redactForLog } from "../pane-screen/pane-redact.ts";
import { recordSendBacks } from "../paperwork/gate.ts";
import { isHeld } from "../paperwork/holds.ts";
import { missList } from "../paperwork/list.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { log, messageOf } from "../pool/pool-state.ts";
import { decisionAskedOf, heldBy, recordRefusedRereview } from "../pool/standoff/pool-standoff.ts";
import type { Entry } from "../queue/queue-entries-and-outcomes.ts";
import { recordReviewerRefusal } from "../queue/queue-reviewer-refusal.ts";
import { REVIEW_BLOCKED_PREFIX } from "../review-blocks/block.ts";
import type { ReviewerPort, ReviewState } from "../reviewer-port/reviewer-port.ts";
import { canBeAnswered, earlierBlock, earlierReviewWord, isReviewPostedAt, isReviewPostedSince, newestReviewOn, reviewVerdict, reviewWordAt, startOfLook } from "../reviewer-port/reviewer-port.ts";
import { closeReviewer } from "./end-reviewer.ts";
import { judgeQuestion, owedPartOf } from "./pool-answered-question.ts";
import { rerunCoveredRefusal } from "./pool-approval-coverage.ts";
import { isWaitingOnlyForReview, startedUnsettledWords } from "./pool-approval-coverage/waiting-for-review.ts";
import { carryEqualPatchApproval } from "./pool-equal-patch.ts";
import { unpostedRereviewOf } from "./pool-rereview-unposted.ts";
import { startedOf } from "./rereview-starts.ts";
import { repliesAfter } from "./rereview-starts/replies.ts";
import { sayOnce } from "./rereview-starts/say-once.ts";
import { recordReviewBeside } from "./review-token-record.ts";
import type { CarriedAndPosted, DecisionPart, EarlyGiven, FreshReviewerRequest, LookRequest, LookResult, LookStarts, PostedAndStartable, PostedPart, PullFound, ReadForLookRequest, ReviewingAndPosted, ReviewingAt, StartableAndEarly, StartForRequest, StuckDialog, UnreadDialogRequest } from "./reviewer-look.types.ts";
import { firstReviewKind, restartRefusalsOf, startAgain } from "./reviewer-start-attempts.ts";
import type { ReviewedHead, StartAnswer } from "./reviewer-start-attempts.types.ts";
import { reviewerWait, reviewLabel } from "./reviewer-start-attempts/fit-wait.ts";
import { isStillBlockedAt, paperworkHoldOf } from "./reviewer-start-attempts/head-holds.ts";
import { rememberReviewers } from "./reviewer-start-attempts/memory-file.ts";
import { startWith } from "./reviewer-start-attempts/recorded-start.ts";
import { unpostedOf } from "./unposted-verdicts.ts";
import { closeEndedReviewer } from "./unposted-verdicts/ended-pane.ts";
import { isAwaitingAnswer, keepRefusedAsk } from "./unposted-verdicts/kept-ask.ts";
export { recordReview, reviewsRecorded } from "./review-token-record.ts";


/** How many refusals in a row, for the same reason, ask a person (A11-241): the first is said on the pull request's own line, the second is Needs you. */
const REFUSED_TWICE = 2;

/** The prefix of the `refusedHeads` key under which a claim problem is said, by its reason (A11-172). A reason is not a `url@head`, so no head's key can clash with it. */
export const CLAIM_PROBLEM = "claim:";

/**
 * Whether a reviewer was started for the head of `state`, has stopped working, and `state` shows no review on the head.
 * @param on the reviewed head, in the pool
 * @param on.ctx the pool
 * @param on.reviewer the reviewer port
 * @param on.url the pull request's address
 * @param on.state the pull request's review state, as read
 */
const didEndWithoutReview = async ({ ctx: context, reviewer, url, state }: ReviewedHead): Promise<boolean> =>
  context.reviewerStarted.has(`${url}@${state.head}`) && await reviewer.settled({ pr: url, head: state.head }) !== "working" && !isReviewPostedAt(state.reviews, state.head);

/** {@link reviewPull}, with no other look at the pull request under way. A head with no review gets its first review's verdict seen to, and one with a review posted gets its re-review's (HEY-145). `context` is the pool, `reviewer` the reviewer port it starts, `url` the pull request, and `given` the state the last look read, with `early` saying whether its start may be early. */
export async function lookAt({ ctx: context, reviewer, url, given }: LookRequest): Promise<LookResult | null> {
  restartRefusalsOf(context).delete(url);
  const state = await readForLook({ ctx: context, reviewer, url, given: given.state });
  if (state === null) return null;
  recordSendBacks(context, url, state.reviews);
  await recheckHold(context, url, state);
  const on: ReviewedHead = { ctx: context, reviewer, url, state };
  const { carried, posted, unposted, started } = await lookStartsOf(on, given);
  await settleLook(on, { carried, posted, unposted, started });
  return { state, unposted };
}

/** Reads again a head of `url` at `state` that `context` holds for paperwork and whose description has changed, started already or not, so the block ends with what was missing (HEY-375). */
async function recheckHold(context: PoolContext, url: string, state: ReviewState): Promise<void> {
  if (isHeld(context.reviewerReposts.get(`${url}@${state.head}`))) await paperworkHoldOf(context, url, state);
}

async function lookStartsOf(on: ReviewedHead, given: EarlyGiven): Promise<LookStarts> {
  const { ctx: context, url, state } = on;
  context.fit.waits.delete(reviewLabel(url));
  forgetEarlierBlocks(context, url, `${url}@${state.head}`);
  const { carried, posted } = await refusalsOf(on);
  const unposted = await unpostedOf(on, { posted });
  const startable = await isStartableOf(on, { posted });
  greenSeenOf(on, { posted, startable });
  const first = await firstStartOf(on, { startable, early: given.early });
  await closeOwedOf(on);
  return { carried, posted, unposted, started: await startedOf(on, first) };
}

async function isStartableOf({ ctx: context, url, state }: ReviewedHead, { posted }: PostedPart): Promise<boolean> {
  const key = `${url}@${state.head}`;
  return !posted && !context.reviewerStarted.has(key) && !isReviewHeld(context, url) && !isStillBlockedAt(context, url, state) && (state.settled || await isWaitingOnlyForReview(context, url, state));
}

async function closeOwedOf(on: ReviewedHead): Promise<void> {
  const { ctx: context, reviewer, url, state } = on;
  const key = `${url}@${state.head}`;
  await closeAnsweredReviewer(on);
  await recordRefusedRereview(context, reviewer, { url, state, seams: { repliesSince: (since) => repliesAfter({ ctx: context, url, key, since }), keepAsk: (text) => keepRefusedAsk(context, key, text), markRefusedOver: (commit) => keepRefusedOver(context, key, commit) } });
  await closeRefusedReviewer(on);
}

async function settleLook(on: ReviewedHead, { carried, posted, unposted, started }: LookStarts): Promise<void> {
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
 * The refusals bookkeeping a look of the head of `on` does before anything else: an equal-patch approval carried for the head stands as its verdict, and a
 * refusal of an earlier head, or of a head whose review is posted unless the reviewer may answer it, is over (HEY-152, HEY-241). An equal-patch approval (a rebase onto main after the pull request below merged) is posted for every rule below, so no reviewer starts and none is owed a verdict. A refusal of a head whose review the reviewer may answer counts, since a re-review may yet be asked for.
 */
async function refusalsOf(on: ReviewedHead): Promise<CarriedAndPosted> {
  const { ctx: context, url, state } = on;
  const head = state.head;
  const carried = await carryEqualPatchApproval(context, url, { state, remember: () => rememberReviewers(context) });
  const posted = carried || isReviewPostedAt(state.reviews, head);
  const needsNoStart = posted && !canBeAnswered(reviewVerdict(state.reviews, head));
  if (didForgetRefusalsExcept(context, url, needsNoStart ? null : `${url}@${head}`)) rememberReviewers(context);
  return { carried, posted };
}

/** Closes the ended `reviewer` of the head of `state`, the pull request at `url`, once its refusal over an earlier block is recorded in the pool `context` (HEY-250): an idle pane holds host room, and no re-review starts while one is live. */
async function closeRefusedReviewer({ ctx: context, reviewer, url, state }: ReviewedHead): Promise<void> {
  const ref = { pr: url, head: state.head };
  const look = context.reviewerMemory.looks.get(`${url}@${state.head}`);
  if (look?.refusedOver === undefined || earlierBlock(state.reviews, state.head) === null) return;
  if (await reviewer.live(ref)) await closeEndedReviewer(context, reviewer, ref);
}

/** Keeps on the look of the head `key`, in the pool `context`, the `commit` of the block its verdict was refused over (HEY-250). */
function keepRefusedOver(context: PoolContext, key: string, commit: string): void {
  const look = context.reviewerMemory.looks.get(key);
  if (look === undefined) return;
  context.reviewerMemory.looks.set(key, { ...look, refusedOver: commit });
  rememberReviewers(context);
}

/**
 * The green bookkeeping of a look of the head of `on`: a head `startable` says a reviewer may be started for, once its checks have settled, is noted green,
 * and every other look forgets the head's green unless `posted` says its review is up.
 */
function greenSeenOf(on: ReviewedHead, { posted, startable }: PostedAndStartable): void {
  const { ctx: context, url, state } = on;
  const key = `${url}@${state.head}`;
  if (startable && state.settled) noteGreen(context, key);
  else forgetGreen(context, url, posted || !state.settled ? null : key);
}

/**
 * The first start a look of the head of `on` makes: a reviewer for a head `startable` says no review has been seen to yet, and only while the pull request
 * still reads open -- early when `early` says so -- and the line that a head started while its checks are still not green was started.
 */
async function firstStartOf(on: ReviewedHead, { startable, early }: StartableAndEarly): Promise<StartAnswer | null> {
  const { ctx: context, reviewer, url, state } = on;
  const key = `${url}@${state.head}`;
  if (!startable || (await context.codeHost.readPullState(url)) !== "OPEN") return null;
  const first = await (early === true ? startEarlyFor(on) : startFor(context, reviewer, { url, state }));
  if (first !== null && !state.settled && context.reviewerStarted.has(key)) log(await startedUnsettledWords(context, url, state));
  return first;
}

/**
 * The dialog a reviewer is stuck on at the head of `on`, as the pool's read carries it (A11-221): a reviewer started for the head with no review posted on it
 * yet, or one re-reviewing a head its block stands on, is helped past a dialog once, when `reviewing` says a reviewer is live for the head and `posted` says
 * its verdict is owed. A reviewer started before its head's approval was carried has no review of its own posted, so it is still helped past a dialog.
 */
async function dialogOf(on: ReviewedHead, { reviewing, posted }: ReviewingAndPosted): Promise<string | null> {
  const { ctx: context, reviewer, url, state } = on;
  const head = state.head;
  const key = `${url}@${head}`;
  const mayShowDialog = context.reviewerStarted.has(key) && (!isReviewPostedAt(state.reviews, head) || context.reviewerRereviewed.has(key));
  const stuck = reviewing && mayShowDialog ? await stoppedDialog(on, { pr: url, head }) : null;
  return stuck === null ? null : await freshReviewerOnce(context, reviewer, { url, state, stuck, owed: !posted });
}

/**
 * The pool's read of the head of `on`, as the board shows it: the head's word, verdict and refusals, the carried approval, the unposted verdict line, and
 * what `found` carries from the look -- whether a reviewer is live, what was started, the took-over and unclaimed notes, and the dialog.
 */
async function pullReadOf(on: ReviewedHead, found: PullFound): Promise<PullRead> {
  const { ctx: context, url, state } = on;
  const head = state.head;
  const { reviewing, carried, started, unposted, tookOver, unclaimed, dialog } = found;
  const key = `${url}@${head}`;
  const rereviewed = reviewing && context.reviewerRereviewed.has(key) && canBeAnswered(reviewVerdict(state.reviews, head));
  return {
    head, settled: state.settled, reviewing, verdict: reviewWordAt(state.reviews, head) ?? (carried ? "approved" : null),
    ...whyUnreviewed(on, started?.refusal ?? restartRefusalsOf(context).get(url) ?? null), unposted, ...(tookOver !== undefined && { tookOver }), ...(unclaimed !== undefined && { unclaimed }),
    ...(dialog !== null && { dialog }), ...(rereviewed && { rereview: true }), ...(await decisionOwed(context, { url, state, reviewing })),
  };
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

/** Forgets, in the pool `context`, the blocked reviews of `url` at every head but the one `kept` names (HEY-275): a new commit is reviewed afresh. */
function forgetEarlierBlocks(context: PoolContext, url: string, kept: string): void {
  const earlier = [...context.reviewerReposts].filter(([key, { blocked }]) => blocked !== undefined && key !== kept && key.startsWith(`${url}@`));
  for (const [key] of earlier) context.reviewerReposts.delete(key);
  if (earlier.length > 0) rememberReviewers(context);
}

/**
 * Puts what herdr's refusals say of the run that holds `url` on its card, or takes it off once none is refused twice. A pull request no run holds has no card: `atomaut doctor` is where it is read. Writes the queue only when the card changes. It runs on every look, so a run that was not finished when its refusal came or went is brought into line once it is.
 * @param context the pool
 * @param url the pull request's address
 */
export function showStartRefusals(context: PoolContext, url: string): void {
  const held = heldBy(context, url);
  if (held === undefined) return;
  const next = recordReviewerRefusal(context.store.get(), held.ticket.key, { note: refusalNoteOf(context, held), now: context.now() });
  if (next !== context.store.get()) context.store.set(next);
}

/**
 * What herdr's refusals say of a run (A11-241): each of its pull requests whose reviewer herdr has refused to start {@link REFUSED_TWICE} times for the same reason, as `<pull request>: <herdr's reason>`, joined; null while none is.
 * A refusal that is not herdr's (a claim another instance holds, checks not green) is never counted, so it never reaches here.
 * @param context the pool
 * @param entry the run whose pull requests' refusals are said
 */
function refusalNoteOf(context: PoolContext, entry: Entry): string | null {
  const lines = pullsOf(entry).flatMap(({ url }) => [...context.reviewerMemory.refusals]
    .filter(([key, { count }]) => key.startsWith(`${url}@`) && count >= REFUSED_TWICE).map(([, { reason }]) => `${pullLabel(url)}: ${reason}`));
  return lines.length > 0 ? lines.join("; ") : null;
}

/**
 * Forgets the refusals of every head of `url` but the one under `kept` (`url@head`): a new head is a new review, and a head whose review is posted keeps none (`kept` null). Returns whether any went.
 * @param context the pool
 * @param url the pull request's address
 * @param kept the `url@head` whose refusals stay, or null for none
 */
function didForgetRefusalsExcept(context: PoolContext, url: string, kept: string | null): boolean {
  const { refusals } = context.reviewerMemory;
  const stale = refusals.keys().filter((key) => key.startsWith(`${url}@`) && key !== kept).toArray();
  for (const key of stale) refusals.delete(key);
  return stale.length > 0;
}

/**
 * Notes the first look that reads a head's checks settled green with no review on it, which the gap to its reviewer's start is counted from (A11-306).
 * @param context the pool
 * @param key the `url@head` of the head
 */
function noteGreen(context: PoolContext, key: string): void {
  if (!context.greenSeen.has(key)) context.greenSeen.set(key, context.now());
}

/**
 * Forgets the green read of every head of `url` but the one under `kept` (`url@head`; none when null): a new head is read afresh, and a head whose checks went red again, or whose review is posted, is counted from its next green (A11-306).
 * @param context the pool
 * @param url the pull request's address
 * @param kept the `url@head` whose green read stays, or null for none
 */
function forgetGreen(context: PoolContext, url: string, kept: string | null): void {
  for (const key of context.greenSeen.keys()) if (key !== kept && key.startsWith(`${url}@`)) context.greenSeen.delete(key);
}

/**
 * The first review of a head, whose refusals of herdr's count toward asking a person (A11-241). `how` says whether it replaces a retired reviewer, for the reviewer figures (A11-519).
 * @param context the pool
 * @param reviewer the reviewer port it starts the reviewer with
 * @param options the pull request, its review state at the head, and whether the start replaces a retired reviewer
 * @param options.url the pull request's address
 * @param options.state the pull request's review state at the head
 * @param options.how whether the start replaces a retired reviewer (`restarts`)
 */
export async function startFor(context: PoolContext, reviewer: ReviewerPort, { url, state, how = {} }: StartForRequest): Promise<StartAnswer> {
  if (await isWaitingForRoom({ ctx: context, reviewer, url, state })) return NO_ROOM;
  return startWith({ ctx: context, reviewer, url, state, kind: { ...(await firstReviewKind(context, url, state)), ...how, counts: true } });
}

/** What a start the host has no room for answers. */
const NO_ROOM: StartAnswer = { refusal: null, tookOver: null, skipped: "fit" };

/** Whether a `reviewer` for `head` of `state`, the pull request at `url` in the pool `context`, would wait to fit the host: asked before its brief is made, which reads the tracker (HEY-207), since a head that waits is not about to be briefed. One herdr already lists takes nothing more. */
async function isWaitingForRoom({ ctx: context, reviewer, url, state: { head } }: ReviewedHead): Promise<boolean> {
  return !await reviewer.live({ pr: url, head }) && reviewerWait(context, url, head) !== null;
}

/**
 * The first review of a head, started by the early pass of green heads (A11-306): the same start, whose refusals count nothing, since the full sweep counts them.
 * @param on the reviewed head, in the pool
 * @param on.ctx the pool
 * @param on.reviewer the reviewer port it starts the reviewer with
 * @param on.url the pull request's address
 * @param on.state the pull request's review state at the head
 */
async function startEarlyFor({ ctx: context, reviewer, url, state }: ReviewedHead): Promise<StartAnswer> {
  if (await isWaitingForRoom({ ctx: context, reviewer, url, state })) return NO_ROOM;
  return startWith({ ctx: context, reviewer, url, state, kind: { ...(await firstReviewKind(context, url, state)), counts: false } });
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
 * Once its verdict is posted, the reviewer for this head closes: its workspace goes, and its checkout stays (`close`). One still working is kept
 * in `closing`, which `releaseReviewers` asks again: a not-convinced verdict starts a round, and no watch reads this run until it ends.
 * A re-review's reviewer is the exception (A11-156): the block that stands at its head is the one it answers, so it closes once it has posted its own review, or has ended its turn. One that ended its turn owing its verdict
 * is kept until a retry is scheduled for it (HEY-145), so the look that prompts it does not close it.
 * @param on the reviewed head
 */
export async function closeAnsweredReviewer(on: ReviewedHead): Promise<void> {
  const { ctx: context, reviewer, url, state } = on;
  const ref = { pr: url, head: state.head };
  const verdict = reviewVerdict(state.reviews, state.head);
  const awaitingOwn = await isAwaitingOwnVerdict(on, verdict);
  if (verdict !== null && !awaitingOwn) recordReviewBeside(context, { pr: url, head: state.head, verdict, posted: newestReviewOn(state.reviews, state.head)?.at ?? context.now() });
  if (verdict === null || awaitingOwn || !await reviewer.live(ref)) return;
  await closeOwnReviewer(context, reviewer, ref);
}

async function isAwaitingOwnVerdict(on: ReviewedHead, verdict: Verdict | null): Promise<boolean> {
  const { ctx: context, reviewer, url, state } = on;
  const key = `${url}@${state.head}`;
  if (!context.reviewerRereviewed.has(key) || hasPostedItsOwn(on)) return false;
  return canBeAnswered(verdict) && (await reviewer.settled({ pr: url, head: state.head }) === "working" || await isKeptForItsVerdict(on));
}

/** Whether the re-reviewer of the head of `url` at `state`, in the pool `context`, has posted a review since it started: its turn's verdict is no longer owed, however long `settled` takes to call the turn over (HEY-559). */
function hasPostedItsOwn({ ctx: context, url, state }: ReviewedHead): boolean {
  const look = context.reviewerMemory.looks.get(`${url}@${state.head}`);
  return look !== undefined && isReviewPostedSince(state.reviews, state.head, startOfLook(look));
}

async function closeOwnReviewer(context: PoolContext, reviewer: ReviewerPort, ref: ReviewerRef): Promise<void> {
  const key = `${ref.pr}@${ref.head}`;
  const answer = await closeReviewer(context, reviewer, ref);
  if ("refusal" in answer) {
    log(answer.refusal);
    context.closing.delete(key);
  } else if (answer.state === "busy") context.closing.set(key, ref);
  else context.closing.delete(key);
}

/** Whether the ended re-reviewer of the head of `on` is still to be asked for its verdict (HEY-145): it owes one, and no retry, which would replace it, is scheduled. */
async function isKeptForItsVerdict(on: ReviewedHead): Promise<boolean> {
  const { ctx: context, url, state } = on;
  const key = `${url}@${state.head}`;
  const owed = unpostedRereviewOf(on);
  if (owed === null || context.reviewerReposts.get(key)?.retryAt !== undefined) return false;
  return !isAwaitingAnswer(context, url, key) && !await owed.handedOver();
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

/**
 * The dialog the head's reviewer is stopped on and the port could not answer (A11-221, contract 1.6): its first line, and whether a fresh reviewer may be tried for it (A11-496: not for Codex's trust dialog, nor for the
 * last look's finding kept by a look that could not be made), or null while the reviewer shows none (a reviewer of 1.5, which has no `unblock`, never does). A dialog the port answered is logged. One it left is logged
 * once per dialog, with its text (contract 2.1), and kept on the pull request's read until a look finds none. A look that could not be made says nothing of a dialog, so the last look's finding at this head stands.
 * @param on the reviewed head
 * @param ref the reviewer's pull request and head
 */
async function stoppedDialog(on: ReviewedHead, ref: ReviewerRef): Promise<StuckDialog | null> {
  const { ctx: context, url } = on;
  const before = context.pullReads.get(url);
  const seen = await readDialogOf(on.reviewer, ref);
  if (seen === null) return null;
  if ("unread" in seen) return unreadDialog({ ctx: context, url, ref, before, why: seen.unread });
  if ("answered" in seen) return answeredDialog(url, ref.head, seen.answered);
  sayOnce(context, `${url}@${ref.head}#dialog:${seen.stuck}`, `${url}: the reviewer stopped on a dialog it cannot answer: "${seen.stuck}"; its text: ${redactForLog(seen.text ?? seen.stuck)}`);
  return { first: seen.stuck, restart: seen.trust !== true };
}

async function readDialogOf(reviewer: ReviewerPort, ref: ReviewerRef): Promise<ReviewerDialog | null> {
  try {
    return (await reviewer.unblock?.(ref)) ?? null;
  } catch (error) {
    return { unread: messageOf(error) };
  }
}

function unreadDialog({ ctx: context, url, ref, before, why }: UnreadDialogRequest): StuckDialog | null {
  sayOnce(context, `${url}@${ref.head}#dialog-unread`, `${url}: the reviewer's dialog could not be looked at (${why}); the last look stands until one can`);
  return before?.head === ref.head && before.dialog !== undefined ? { first: before.dialog, restart: false } : null;
}

function answeredDialog(url: string, head: string, answered: string): null {
  log(`${url}: answered the reviewer's dialog at ${head.slice(0, 8)}: "${answered}"`);
  return null;
}

/**
 * The first line of the dialog `stuck` that the reviewer of `url` at the head of `state` is stopped on, once the pool `context` has tried one fresh reviewer for the head in its place through `port` (A11-496), or null when it
 * did, so no person is asked. Only a head still `owed` its review gets one: a re-review's head has its review posted, and a carried approval needs none. A dialog the fresh reviewer may not be tried for, a head that had
 * its fresh reviewer already, and a start that was skipped keep the dialog for a person. A refused start does not: the port closes the stuck reviewer before it starts one, so the next look finds what is left. Nothing is
 * pressed in the dialog.
 * A replacement the host has no room for is still owed (HEY-143), so the one try is not spent on it.
 */
async function freshReviewerOnce(context: PoolContext, port: ReviewerPort, { url, state, stuck, owed }: FreshReviewerRequest): Promise<string | null> {
  const key = `${url}@${state.head}`;
  if (!owed || !stuck.restart || context.reviewerDialogRestarts.has(key)) return stuck.first;

  context.reviewerDialogRestarts.add(key);
  const started = await startAgain({ ctx: context, port, url, state, counts: false, stuck: true });
  if (started.skipped === "fit") context.reviewerDialogRestarts.delete(key);
  if (started.skipped !== undefined) return stuck.first;
  const head = state.head.slice(0, 8);
  log(started.refusal === null ? `${url}: a fresh reviewer was started at ${head}, once, because its reviewer stopped on a dialog the board cannot classify`
    : `${url}: a fresh reviewer for the dialog at ${head} could not be started (${started.refusal}); the next look reads what is left`);
  return null;
}

/**
 * The state a look is made on: the one its caller read, else a read of the pull request. A reviewer that ended with no review on the pull request is about to have its verdict file posted again, so a state that shows no review is read afresh first (A11-356):
 * the code host may answer from a read made a few seconds ago, before the reviewer posted, and a verdict must not be posted twice.
 * @param on the pool, the reviewer port, the pull request's address, and the state the caller read, if any
 * @param on.ctx the pool
 * @param on.reviewer the reviewer port
 * @param on.url the pull request's address
 * @param on.given the state the caller read, if any
 */
async function readForLook({ ctx: context, reviewer, url, given }: ReadForLookRequest): Promise<ReviewState | null> {

  const state = given ?? await context.codeHost.readReviewState(url);
  if (state === null || !await didEndWithoutReview({ ctx: context, reviewer, url, state })) return state;
  return (await context.codeHost.readReviewState(url, { fresh: true })) ?? state;
}
