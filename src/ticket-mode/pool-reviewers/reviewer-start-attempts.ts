/**
 * The first start of a reviewer for a pull request's head, and the start attempts that follow it: what a start is given as its brief, how a refusal or a claim is answered, and the pool's memory of the reviewers it started.
 */
import { type Look, readReviewerMemory, type ReviewerMemory, type ReviewerPort, type ReviewState, reviewPostedAt, writeReviewerMemory } from "../reviewer-port.ts";
import { log, messageOf } from "../pool-state.ts";
import { claimWaitsHeardBy, NEXT_TRY_WORDS } from "../claim-retry.ts";
import { onlyApprovalRed } from "../pool-approval-coverage.ts";
import { recordStart } from "../reviewer-restarts.ts";
import { REVIEW_LEASE_MS } from "../../ticket-port/review-claim.ts";
import { type Entry } from "../queue/queue-entries-and-outcomes.ts";
import { diffLines } from "../board-view/ticket-change.ts";
import { type PoolContext } from "../pool-context.ts";
import { pullsOf } from "../board-view/view-types-and-filters.ts";
import { pullLabel } from "../board-view/pull-label.ts";
import { parsePull } from "../board-view/pull-url.ts";
import { holdingClaim, type Wait, waitKept } from "../host-pressure/pool-fit.ts";
import { ticketRunKeys } from "../host-pressure/run-keys.ts";
import { runUnitName } from "../run-scope/scope.ts";
import { herdrStartRefusalReason } from "../../herdr-agents.ts";
import { closedWorkLines, closedWorkOf } from "../closed-work-account.ts";
import { ticketDir } from "../ticket-paths.ts";
import { contractOf } from "../done-when.ts";
import { partialLineOf, partialStepOf } from "../board-view/plan-steps.ts";
import { judgedStepOf } from "../judged-step.ts";
import { closingWordOf, leavesTicketOpen, type Sibling } from "../closing-word.ts";
import { decisionsOf, hasDecisionsSection, unsupportedClaims } from "../ticket-decisions.ts";
import { planDecisions, planStepSection } from "../pool-ticket-text.ts";
import { refreshTicketText } from "../pool-held-text.ts";
import { escalationList } from "../escalation.ts";
import { heldBy } from "../pool-standoff.ts";
import { asksNothingOfReviewer } from "../standoff-words.ts";
import type { StartHow } from "../../plugins/contracts/reviewer.ts";
import type { ReviewBodyLine, ReviewBrief, ReviewClosing, ReviewerRef, ReviewerReply, ReviewStep } from "../../plugins/contracts/reviewer.ts";
import type { PullState } from "../source.ts";
import { attempt } from "../../lib/attempt.ts";
import { withoutKeys } from "../../lib/without-keys.ts";
import { startsOnFallback } from "../reviewer-stall/record.ts";
import { errorLine } from "../error-line.ts";

/**
 * Writes what the reviewers remember, after taking in what `ticket:review` recorded since the pool last read the file: a write of the pool's copy alone would drop it, and the pool would then start a second reviewer on that head. A file that cannot be written is said, and the reviewers carry on for this run.
 * @param ctx the pool
 */
export const rememberReviewers = (ctx: PoolContext): void => {
  const { reviewerFile, reviewerMemory, reviewerOn } = ctx;
  if (!reviewerOn) return;
  adoptRememberedReviewers(ctx);
  const written = attempt(() => writeReviewerMemory(reviewerFile, reviewerMemory));
  if (!written.ok) log(`${reviewerFile} cannot be written, so a restart may start a reviewer again: ${messageOf(written.error)}`);
};

/** The most replies a re-review's prompt quotes, the newest: the prompt is one argument of one herdr call, and a head with a long thread must still be asked. */
const MAX_REPLIES_QUOTED = 10;

/**
 * The key under which a dropped re-review is kept in `reviewerDropped`, which keys a first start by `url@head` alone: the two are dropped apart.
 * @param key the `url@head` the re-review is kept under, as a first start keys it
 */
export const rereviewKey = (key: string): string => `${key}#rereview`;

/**
 * What a start of a reviewer answered: the refusal that started none (null when there is none), the expired claim it took over (null when it took none), and why the head's claim could not be written
 * (A11-172; absent when it could): with a refusal the claim is why nothing started, and without one the reviewer started with no claim, because no other instance is seen.
 */
export type StartAnswer = Readonly<{ refusal: string | null; tookOver: string | null; unclaimed?: string; skipped?: NoRestart; label?: string }>;

/**
 * Why a fresh reviewer was not started after all (A11-519), read again right before the start: its reviewer is `working` again, the pull request could not be read afresh (`unread`), its head `moved`, a review at the head
 * was `posted` meanwhile, or, for a caller that asks, the reviewer's verdict `file` is there now. Nothing is owed a fresh reviewer in any of them, now. `review-blocked` is a head whose reviewer said it can give no verdict (HEY-275): only a restart asked for, or a new commit, starts another. `fit` is the one refusal of any start, not only a fresh one: the host has no room for a reviewer now (HEY-143), and a later look asks again.
 */
type NoRestart = "working" | "unread" | "moved" | "posted" | "file" | "fit" | "review-blocked";

/**
 * The pull request body a reviewer reads, as the host gave it; empty when the host gave none.
 * @param state the pull request's review state, as the host gave it
 */
export const bodyOf = (state: ReviewState): string => String(state.view.body ?? "");

/** How a start is recorded: the set that holds its `url@head` before the start, the key `reviewerDropped` keeps it under when it is un-recorded, what it is called in a log line, the pull request body it starts with (its look, A11-235), and whether a refusal of herdr's is counted toward asking a person: the sweep that only starts first reviews early (A11-306) does not count, so the count stays the one per full sweep it was (A11-241). */
type StartKind = Readonly<{ recorded: Set<string>; droppedKey: (key: string) => string; says: string; brief: ReviewBrief; adopts: boolean; body: string; counts: boolean; restarts?: true; standsIn?: true }>;

const withUnclaimed = (reason: string | undefined): { unclaimed?: string } => (reason === undefined ? {} : { unclaimed: reason });

/** How soon after the required checks go green a head with no review is to have its reviewer started (A11-306): the idle gaps of 9 to 22 minutes between a green head and a review were measured on 2026-10-26. */
export const REVIEW_START_LIMIT_MS = 2 * 60_000;

/**
 * The first review of a head: recorded in `reviewerStarted`, under the key `reviewerDropped` has always held it by.
 * @param ctx the pool
 * @param url the pull request's address
 * @param state the pull request's review state, as read
 */
export const firstReviewKind = async (ctx: PoolContext, url: string, state: ReviewState): Promise<Omit<StartKind, "counts">> =>
  ({ recorded: ctx.reviewerStarted, droppedKey: (key) => key, says: "for", brief: await briefOf(ctx, url, state), adopts: true, body: bodyOf(state) });

/**
 * What the pool tells a reviewer of the ticket behind `url` (A11-156): the Done-when and Acceptance (HEY-302) of the run that holds the pull request, since the reviewer cannot read the tracker, and the ticket's explicit decisions (A11-213), which bind the reviewer ahead of its general rules. Null when no run holds
 * it (one a person opened, or a run since removed) or its ticket has no such section: the reviewer is then told the pull request is the only copy of the contract it has.
 * A pull request whose body says `Partial: step N of M` also carries the step it is judged against (A11-175, `judged-step.ts`, HEY-323), with the plan's section for it when the run that holds the pull request has a plan file with one, else null.
 * It carries the word it names its ticket with (`closing`, A11-274) when its run holds other pull requests, its body names a step, or its `Partial:` line leaves the ticket to do (HEY-140).
 * The ticket is read from the tracker first (HEY-207), so the brief holds what the ticket says now. The plan's decisions bind the reviewer beside the ticket's, and the escalation list is the one thing they cannot override. The reviewer cannot read the ticket's folder, so it is handed what the ticket's earlier pull requests held when they were closed unmerged.
 * @param ctx the pool
 * @param url the pull request's address
 * @param state the pull request's review state, as read
 */
export async function briefOf(ctx: PoolContext, url: string, state: ReviewState): Promise<ReviewBrief> {
  const holder = heldBy(ctx, url);
  if (holder !== undefined) await refreshTicketText(ctx, holder.ticket.key);
  const held = heldBy(ctx, url);
  const step = reviewStepOf(ctx, held, { url, body: bodyOf(state) });
  const decisions = decisionsOf(held?.ticket.description);
  const planned = held === undefined ? null : planDecisions(ctx, held.ticket.key);
  const closedWork = held === undefined ? null : closedWorkLines(closedWorkOf(ticketDir(ctx.settings, held.ticket.key)));
  const closing = held === undefined ? null : await closingOf(ctx, url, held, bodyOf(state));
  const approvalOnlyRed = await onlyApprovalRed(ctx, state);
  return {
    doneWhen: contractOf(held?.ticket.description),
    ...(approvalOnlyRed ? { approvalOnlyRed } : {}),
    ...(decisions === null ? {} : { decisions }),
    ...(planned === null ? {} : { planDecisions: planned, escalation: escalationList() }),
    ...(closedWork === null ? {} : { closedWork }),
    ...(step === null ? {} : { step }),
    ...(closing === null ? {} : { closing }),
  };
}

/** The step the pull request `pull` is judged against, from its address, its body and the run `held` that holds it, with the plan's section for it read through `ctx`, or null when there is none to judge. */
function reviewStepOf(ctx: PoolContext, held: Entry | undefined, pull: Readonly<{ url: string; body: string }>): ReviewStep | null {
  const step = judgedStepOf(pull.body, held?.steps ?? [], pull.url);
  return step === null ? null : { ...step, section: held === undefined ? null : planStepSection(ctx, held.ticket.key, step.step) };
}

/**
 * The word the pull request at `url` names its ticket with (A11-274), from its `body`'s `Partial:` line and step and the run's other pull requests: one the run last read merged (`pullStates`) is merged, since that is final, and any other is read from the host now,
 * since an open one may have merged and a closed one reopened since the run's read. Null when the run holds no other and the body names no step and no `Partial:` line that leaves the ticket to do, so the reviewer judges the word as before, and when a sibling's state cannot be read:
 * a word worked out from a guess would be told to the reviewer as a fact.
 * @param ctx the pool
 * @param url the pull request's address
 * @param held the run that holds the pull request
 * @param body the pull request's body
 */
async function closingOf(ctx: PoolContext, url: string, held: Entry, body: string): Promise<ReviewClosing | null> {
  const others = pullsOf(held).filter((pull) => pull.url !== url);
  const [step, partial] = [partialStepOf(body), partialLineOf(body)];
  if (others.length === 0 && step === null && !leavesTicketOpen(partial)) return null;
  const siblings = await Promise.all(others.map(async (pull) => ({ url: pull.url, state: held.pullStates?.[pull.url] === "merged" ? "merged" as const : await hostStateOf(ctx, pull.url) })));
  const known = siblings.filter((sibling): sibling is Sibling => sibling.state !== null);
  return known.length < siblings.length ? null : closingWordOf({ key: held.ticket.key, step, partial, siblings: known });
}

/**
 * A pull request's state as the host says it now, in the run's words, or null when the host does not say.
 * @param ctx the pool
 * @param url the pull request's address
 */
async function hostStateOf(ctx: PoolContext, url: string): Promise<PullState | null> {
  const state = (await ctx.codeHost.readPullState(url))?.toLowerCase();
  return state === "open" || state === "merged" || state === "closed" ? state : null;
}

/** The lines that differ between the text `before` and the text `after`, trimmed, with the blank lines left out. */
export const changedLines = (before: string, after: string): ReviewBodyLine[] =>
  diffLines(before.trim(), after.trim()).flatMap(({ kind, text }): ReviewBodyLine[] => (kind === "same" || text.trim() === "" ? [] : [{ kind, text }]));

/** What has answered a review beside the pull request's replies: the lines of the description, of the ticket's Decisions and of the plan's that changed, and what the person's session answered. */
export type AnsweredBy = Readonly<{ changed: readonly ReviewBodyLine[]; decided: readonly ReviewBodyLine[]; amended: readonly ReviewBodyLine[]; session: readonly ReviewerReply[] }>;

/**
 * One pull request at its head, in the pool that reviews it. `replaces` is set for a start that stands in for a reviewer just retired: one the host has no room for is kept as owed (HEY-143), since nothing else would ask for it again. `fresh` is set
 * for the fresh re-review of a verdict's cycle (HEY-145): the cycle asks again for one the host has no room for, and `counts` says whether herdr's refusal of it counts. `standsIn` is set for a re-review briefed as the one before it was,
 * which keeps that one's look.
 */
export type ReviewedHead = Readonly<{ ctx: PoolContext; reviewer: ReviewerPort; url: string; state: ReviewState; replaces?: true; fresh?: Readonly<{ counts: boolean }>; standsIn?: true }>;

/** What answered a review, as a re-review's brief carries it: {@link AnsweredBy}, the pull request's replies, and whether the review was a request for a decision. */
export type Answers = AnsweredBy & Readonly<{ replies: readonly ReviewerReply[]; askedDecision: boolean }>;

/** Whether the reviewer of the pull request at `url` said it can give no verdict on `head`, in the pool `ctx`, and nothing has ended that since (HEY-275). */
export const isReviewBlocked = (ctx: PoolContext, url: string, head: string): boolean => ctx.reviewerReposts.get(`${url}@${head}`)?.blocked !== undefined;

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

export const restartRefusalsOf = (ctx: PoolContext): Map<string, string> => {
  const held = restartRefusals.get(ctx) ?? new Map<string, string>();
  restartRefusals.set(ctx, held);
  return held;
};

/**
 * Makes the `start` of a fresh reviewer for the head of `on`, unless {@link noRestartFor} or the caller's last look says the head is owed none now, which is answered as `skipped`.
 * @param on the reviewed head, in the pool
 * @param on.ctx the pool
 * @param on.reviewer the reviewer port
 * @param on.url the pull request's address
 * @param on.state the pull request's review state at the head
 * @param look what the fresh start looks again at
 * @param look.posted whether the verdict is among the reviews at the head
 * @param look.stillOwed the caller's last look, which says whether the head is still owed a verdict
 * @param look.stuck whether the reviewer being replaced is stopped on a dialog
 * @param start starts the reviewer, once the look finds it owed
 */
export async function startOnLookingAgain({ ctx, reviewer, url, state }: ReviewedHead, { posted, stillOwed, stuck }: FreshLook, start: () => Promise<StartAnswer>): Promise<StartAnswer> {
  if (isReviewBlocked(ctx, url, state.head)) return { refusal: null, tookOver: null, skipped: "review-blocked" };
  const skipped = await noRestartFor(ctx, reviewer, { ref: { pr: url, head: state.head }, posted, stuck }) ?? (stillOwed?.() === false ? "file" : null);
  if (skipped === "posted") forgetPostedHead(ctx, url, state.head);
  if (skipped !== null) return { refusal: null, tookOver: null, skipped };
  const started = await start();
  if (started.refusal !== null) restartRefusalsOf(ctx).set(url, started.refusal);
  return started;
}

/** Forgets, in the pool `ctx`, the repost record of `url` at `head`, whose review was posted while a fresh reviewer was owed it, and says so: the head owes nothing (A11-519). */
function forgetPostedHead(ctx: PoolContext, url: string, head: string): void {
  if (ctx.reviewerReposts.delete(`${url}@${head}`)) rememberReviewers(ctx);
  log(`${url}: a review at ${head.slice(0, 8)} was posted meanwhile, so no fresh reviewer is started`);
}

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

/**
 * Starts the reviewer for `url` at `head` (A11-119's one start path, and A11-156's re-review by the same path). Recorded BEFORE the start, so an instance stopped while the reviewer starts never
 * starts it again for this head; a refusal un-records it. A first review adopts one herdr already lists for this head, where a re-review has none to adopt. The port claims the head for
 * this instance first (A11-149), so a head another instance holds is refused here. A refusal is said once per `url@head`, so a sweep every few minutes does
 * not repeat it for a pull request that stays red. Each start that went ahead is counted for the restart figure, a restart when `kind` says so (A11-519), and written with the memory, so a restart of the board keeps the hour's count.
 * A reviewer herdr already lists for the head is adopted, and takes nothing more of the host; one to be started waits until it fits it, and is then not recorded as started (HEY-143). `ctx` is the pool and `reviewer` the port it starts it for.
 * A refusal is counted before the memory is written, so a restart keeps the count.
 */
export async function startWith(ctx: PoolContext, reviewer: ReviewerPort, url: string, head: string, kind: StartKind): Promise<StartAnswer> {
  const { reviewerDropped } = ctx;
  const key = `${url}@${head}`;
  const dropped = kind.droppedKey(key);
  const adopted = kind.adopts && await reviewer.live({ pr: url, head });
  if (!adopted && reviewerWait(ctx, url, head) !== null) return { refusal: null, tookOver: null, skipped: "fit" };
  const { recordedBefore, earlierLook } = recordedStartOf(ctx, { url, head, kind, adopted });
  reviewerDropped.delete(dropped);
  rememberReviewers(ctx);
  const started = adopted ? null : await holdingClaim(ctx, reviewLabel(url), () => reviewer.start({ pr: url, head }, kind.brief, ...howOf(ctx, url, key)));
  const refusal = started !== null && "refusal" in started ? started.refusal : null;
  const counted = kind.counts && countStartRefusal(ctx, key, refusal);
  if (started === null) {
    if (counted) rememberReviewers(ctx);
    return { refusal: null, tookOver: null };
  }
  if (!("refusal" in started)) return startedCleanOf(ctx, { url, head, started, kind });
  return refusedStartOf(ctx, { url, head, kind, started, recordedBefore, earlierLook });
}

/** How the reviewer of the head `key` of `url`, in the pool `ctx`, is started (contract 2.4 and 2.6), as the arguments after its brief: none when it starts as usual and no sweep listens for its claim's wait (HEY-337). */
function howOf(ctx: PoolContext, url: string, key: string): [] | [StartHow] {
  const claimWaits = claimWaitsHeardBy(ctx, url);
  const how: StartHow = { ...(startsOnFallback(ctx.settings.stateDir, key) ? { fallback: true as const } : {}), ...(claimWaits === undefined ? {} : { claimWaits }) };
  return Object.keys(how).length === 0 ? [] : [how];
}

/**
 * The look a start of `head` of `url` records in the pool `ctx` before it starts the reviewer, and what an earlier start left: whether the head was recorded before this one,
 * the look that recorded it, and the look this start writes -- the brief's decisions when a run holds the pull request, the lines of the ticket's Decisions
 * that summoned a re-review (A11-290), and the stand-in a `kind` stands in for (HEY-145). `briefed` is what the reviewer started here reads (HEY-325): an `adopted` one was not started here, so what it read is not known. The decisions a start was briefed with are known only when a run holds the pull request: with none, the brief carries no ticket, and a later change cannot be told from the first sight of them.
 */
function recordedStartOf(ctx: PoolContext, { url, head, kind, adopted }: Readonly<{ url: string; head: string; kind: StartKind; adopted: boolean }>): Readonly<{ recordedBefore: boolean; earlierLook: Look | undefined }> {
  const key = `${url}@${head}`;
  const { looks } = ctx.reviewerMemory;
  const recordedBefore = kind.recorded.has(key);
  const earlierLook = looks.get(key);
  kind.recorded.add(key);
  const decisions = heldBy(ctx, url) === undefined ? {} : { decisions: kind.brief.decisions ?? "", plan: kind.brief.planDecisions ?? "" };
  const stoodIn = kind.standsIn === true ? earlierLook : undefined;
  const look = stoodIn === undefined ? freshLook(ctx.now(), kind, decisions) : standInLook(stoodIn, ctx.now());
  looks.set(key, briefedLook(look, adopted ? undefined : decisions.decisions));
  return { recordedBefore, earlierLook };
}

/**
 * What a start of `head` of `url` the port started with no refusal records in the pool `ctx`, and the answer the look carries: why the reviewer has no claim,
 * kept with the start so the board keeps saying so across a restart (A11-172), the head its seat's reviewer was started for, the seat's keys on the fit,
 * the line the start said, the green gap a fresh head's start asks for, and the taken-over claim (A11-149). `kind` says what was started and how, and
 * `started` is what the port answered for it. The port recorded the head its seat's reviewer was started for, and it is written now, so a restart reads that reviewer as live.
 */
function startedCleanOf(ctx: PoolContext, { url, head, started, kind }: Readonly<{ url: string; head: string; started: Readonly<{ label: string; tookOver?: string; unclaimed?: string }>; kind: StartKind }>): StartAnswer {
  const key = `${url}@${head}`;
  if (started.unclaimed === undefined) ctx.reviewerMemory.unclaimed.delete(key);
  else ctx.reviewerMemory.unclaimed.set(key, started.unclaimed);
  recordStart(ctx.reviewerMemory.starts, { key, at: ctx.now(), restart: kind.restarts === true });
  ctx.fit.reviewerKeys.set(runUnitName(started.label), reviewerKeys(ctx, url));
  rememberReviewers(ctx);
  log(`${url}: started ${started.label} ${kind.says} ${head.slice(0, 8)}`);
  if (kind.recorded === ctx.reviewerStarted) sayGreenGap(ctx, url, head, key);
  if (started.tookOver !== undefined) log(`${url}: ${started.tookOver}`);
  return { refusal: null, tookOver: started.tookOver ?? null, label: started.label, ...withUnclaimed(started.unclaimed) };
}

/**
 * What a start of `head` of `url` the port refused says and rolls back in the pool `ctx`: what an earlier start recorded is put back when this one is
 * refused, so the body it saw is still the one a later look compares with, and the refusal is said once per `url@head`, so a sweep every few minutes does
 * not repeat it for a pull request that stays red (A11-149). `kind` says what was started and how, `started` is the refusal the port answered, and
 * `recordedBefore` and `earlierLook` are what the start recorded before it was refused.
 */
function refusedStartOf(ctx: PoolContext, { url, head, kind, started, recordedBefore, earlierLook }: Readonly<{ url: string; head: string; kind: StartKind; started: Readonly<{ refusal: string; unclaimed?: string }>; recordedBefore: boolean; earlierLook: Look | undefined }>): StartAnswer {
  const { refusedHeads, reviewerDropped } = ctx;
  const { looks } = ctx.reviewerMemory;
  const key = `${url}@${head}`;
  const dropped = kind.droppedKey(key);
  if (!recordedBefore) { kind.recorded.delete(key); reviewerDropped.add(dropped); }
  if (earlierLook === undefined) looks.delete(key);
  else looks.set(key, earlierLook);
  rememberReviewers(ctx);
  if (!refusedHeads.has(dropped)) { refusedHeads.add(dropped); log(errorLine(`${started.refusal}${nextTryOf({ unclaimed: started.unclaimed, restarts: kind.restarts })}`, { code: "reviewer-start-failed", ticket: heldBy(ctx, url)?.ticket.key })); }
  return { refusal: started.refusal, tookOver: null, ...withUnclaimed(started.unclaimed) };
}

/** When a refused start is tried again, for the log (HEY-337): said of a claim that could not be made (`unclaimed`), except for a fresh reviewer for an ended one (`restarts`), whose next try has a time of its own. PURE. */
const nextTryOf = ({ unclaimed, restarts }: Readonly<{ unclaimed?: string; restarts?: true }>): string => (unclaimed === undefined || restarts === true ? "" : NEXT_TRY_WORDS);

/** The look of a start of `kind` at `at` that stands in for none, with the `decisions` known of its brief. It keeps the lines of the ticket's Decisions that summoned a re-review, so that one that stays not convinced after them can be shown to the planner (A11-290). PURE. */
function freshLook(at: number, kind: StartKind, decisions: Pick<Look, "decisions" | "plan">): Look {
  const { rereview } = kind.brief;
  const decided = (rereview?.decisions ?? []).filter(({ kind: change }) => change === "added").map(({ text }) => text).join("\n");
  return { at, body: kind.body, ...decisions, ...(decided === "" ? {} : { decided }), ...(rereview === undefined ? {} : { rereview }) };
}

/** `look` with the Decisions its reviewer was started with, `briefed`, where this start knows them (HEY-325). PURE. */
const briefedLook = (look: Look, briefed: string | undefined): Look => (briefed === undefined ? look : { ...look, briefed });

/** The look of a re-review started at `startedAt` that stands in for the one `look` is of: that one's, so what its brief did not tell is still new (HEY-145), less the question the door would not post. PURE. */
const standInLook = (look: Look, startedAt: number): Look => ({ ...withoutKeys(look, "asked", "askedAt", "refusedOver", "briefed"), startedAt });

/** The keys the peaks of a reviewer of `url` on the board of `ctx` are kept under (HEY-143): its ticket's kind when a run holds the pull request, else its repository's. */
function reviewerKeys(ctx: PoolContext, url: string): string[] {
  const held = heldBy(ctx, url);
  if (held !== undefined) return ticketRunKeys("reviewer", held, Object.keys(ctx.settings.clones));
  return [`run:reviewer:${parsePull(url)?.repo ?? "unknown"}`];
}

/** Why the reviewer of `url` at `head` on the board of `ctx` waits to fit the host, said once for a head, or null when it starts (HEY-143). */
export function reviewerWait(ctx: PoolContext, url: string, head: string): Wait | null {
  const wait = waitKept(ctx, reviewLabel(url), { role: "reviewer", keys: reviewerKeys(ctx, url) });
  const said = `${url}@${head}`;
  if (wait === null || ctx.fit.said.has(said)) return wait;
  ctx.fit.said.add(said);
  log(`${url}: its reviewer at ${head.slice(0, 8)} ${wait.wait}`);
  return wait;
}

/** What the wait of a reviewer of `url` is kept under. PURE. */
export const reviewLabel = (url: string): string => `a review of ${pullLabel(url)}`;

/**
 * Counts a start that came to `refusal` for `key` (`url@head`), or clears the count when it started (`refusal` null) (A11-241). Only herdr's own refusal to start an agent counts (`herdrStartRefusalReason`): any other refusal
 * is something else in the way, and ends the run of herdr's. The same reason as last time adds one; a different reason starts again at 1. Returns whether the memory changed, for the caller to write.
 * @param ctx the pool
 * @param key the `url@head` the start is for
 * @param refusal what the start was refused with, or null when it started
 */
function countStartRefusal(ctx: PoolContext, key: string, refusal: string | null): boolean {
  const { refusals } = ctx.reviewerMemory;
  const reason = refusal === null ? null : herdrStartRefusalReason(refusal);
  if (reason === null) return refusals.delete(key);
  const before = refusals.get(key);
  refusals.set(key, { reason, count: before?.reason === reason ? before.count + 1 : 1 });
  return true;
}

/**
 * Says how long after its checks were first read green a head's reviewer started, and that it was late when it was past {@link REVIEW_START_LIMIT_MS}, so the idle gaps show in the log (A11-306). Forgets the head's green.
 * @param ctx the pool
 * @param url the pull request's address
 * @param head the head the reviewer started for
 * @param key the `url@head` of the head
 */
function sayGreenGap(ctx: PoolContext, url: string, head: string, key: string): void {
  const seen = ctx.greenSeen.get(key);
  ctx.greenSeen.delete(key);
  if (seen === undefined) return;
  const gap = ctx.now() - seen;
  log(`${url}: the reviewer started ${Math.round(gap / 1000)} s after the checks of ${head.slice(0, 8)} were first read green${gap > REVIEW_START_LIMIT_MS ? `, later than the ${REVIEW_START_LIMIT_MS / 60_000} minutes it is to start within` : ""}`);
}

/**
 * The brief of a re-review (A11-156, A11-235, A11-250): the ticket's brief, and what answered the review. A reply or a new description line that claims a person decided something is `unsupported` unless it links the
 * ticket, and a ticket that states no decisions supports none (`ticketUrl` null); what the person's session answered (`session`) is the board's own record, and is never one. Only the replies the brief quotes are checked, so a long thread cannot make the prompt too long to start. `askedDecision` says the review answered was the reviewer's `needs a decision` comment and no block (HEY-82).
 * `brief` is the ticket's, `held` the run that holds the pull request, and `replies`, `changed`, `decided` and `amended` what answered the review.
 */
export function rereviewBrief(brief: ReviewBrief, held: Entry | undefined, { replies, changed, decided, amended, session, askedDecision }: Answers): ReviewBrief {
  const ticketUrl = held !== undefined && hasDecisionsSection(held.ticket.description) ? held.ticket.url : null;
  const quoted = [...replies, ...session].slice(-MAX_REPLIES_QUOTED);
  const claimed = [...quoted.filter((reply) => !session.includes(reply)).map(({ text }) => text), ...changed.filter(({ kind }) => kind === "added").map(({ text }) => text)];
  const unsupported = unsupportedClaims(claimed, ticketUrl);
  return { ...brief, rereview: { replies: quoted, ...(changed.length === 0 ? {} : { body: changed }), ...(decided.length === 0 ? {} : { decisions: decided }), ...(amended.length === 0 ? {} : { planDecisions: amended }), ...(unsupported.length === 0 ? {} : { unsupported }), ...(askedDecision ? { askedDecision } : {}) } };
}

/**
 * The lines of the ticket's decisions that changed since `look` (A11-250): for a pull request a run holds, the decisions its ticket states now, against the decisions the head's last start was briefed with. Empty when no run holds the pull request
 * (no ticket is known), or the look is older than decisions were kept and so does not know them: such a head is re-reviewed by a reply or the body only. The deciding agent's decision to uphold the review is no change the reviewer is asked about: the worker answers the review (A11-553).
 * @param look the head's last look, if any
 * @param held the run that holds the pull request, if one does
 */
export function decisionsChangeSince(look: Look | undefined, held: Entry | undefined): ReviewBodyLine[] {
  if (look?.decisions === undefined || held === undefined) return [];
  return changedLines(look.decisions, decisionsOf(held.ticket.description) ?? "").filter(({ text }) => !asksNothingOfReviewer(text));
}

/**
 * Takes in what the reviewer memory file says and the pool does not: a start `ticket:review` made, its `url@head` and its seat's head. The latest sighting of each instance is taken from the pool's copy or the file's, since `ticket:review` may have seen a second instance since this pool last wrote; one past the lease says nothing now, so it is neither taken in nor kept.
 * @param ctx the pool
 */
export function adoptRememberedReviewers(ctx: PoolContext): void {
  const { reviewerDropped, reviewerFile, reviewerMemory, reviewerRereviewed } = ctx;
  const { memory } = readReviewerMemory(reviewerFile);
  adoptStartedHeads(ctx, memory);
  for (const key of memory.rereviewed) if (!reviewerDropped.has(rereviewKey(key))) reviewerRereviewed.add(key);
  for (const [label, head] of memory.heads) reviewerMemory.heads.set(label, head);
  for (const [instance, at] of memory.seen) reviewerMemory.seen.set(instance, Math.max(at, reviewerMemory.seen.get(instance) ?? at));
  for (const [instance, at] of reviewerMemory.seen) if (ctx.now() - at >= REVIEW_LEASE_MS) reviewerMemory.seen.delete(instance);
  adoptUnclaimed(ctx, memory);
}

/**
 * Takes in the heads `memory` says `ticket:review` started that the pool `ctx` did not: each becomes started, with its look, unless the pool dropped it
 * or had already started it (A11-235). A head the pool holds keeps its own look, which is the newer, and one it un-recorded after a refused start is not brought back.
 */
function adoptStartedHeads(ctx: PoolContext, memory: ReviewerMemory): void {
  const { reviewerDropped, reviewerStarted, reviewerMemory } = ctx;
  for (const key of memory.started) {
    if (reviewerDropped.has(key) || reviewerStarted.has(key)) continue;
    reviewerStarted.add(key);
    const look = memory.looks.get(key);
    if (look !== undefined && !reviewerMemory.looks.has(key)) reviewerMemory.looks.set(key, look);
  }
}

/**
 * Takes in why a start `ticket:review` made has no claim, for the heads the pool `ctx` still started: `memory`'s unclaimed reasons for started heads the
 * pool does not already hold a reason for.
 */
function adoptUnclaimed(ctx: PoolContext, memory: ReviewerMemory): void {
  const { reviewerStarted, reviewerMemory } = ctx;
  for (const [key, reason] of memory.unclaimed) if (reviewerStarted.has(key) && !reviewerMemory.unclaimed.has(key)) reviewerMemory.unclaimed.set(key, reason);
}
