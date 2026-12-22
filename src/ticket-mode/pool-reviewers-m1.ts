/**
 * Split out of `src/ticket-mode/pool-reviewers.ts` so every part stays within 500 lines (max-lines burndown, module 37 declarations).,Moved: NoRestart, REVIEW_START_LIMIT_MS, ReviewedHead, StartAnswer, StartKind, adoptRememberedReviewers, adoptStartedHeads, adoptUnclaimed, bodyOf, briefOf, closingOf, countStartRefusal, forgetAttempts, forgetPull, hostStateOf, isRefusedOverEarlier, keepFirstDecisions, keepOwed, promptAgain, recordReview, recordedStartOf, refusedStartOf, releaseReviewers, rememberReviewers, repliesAfter, repliesToQuote, rereviewAgain, rereviewKey, reviewLabel, reviewerKeys, reviewerWait, sayGreenGap, standInLook, startBriefedRereview, startWith, startedCleanOf, withUnclaimed. The reasoning each declaration carries moved with it.
 */
// @ts-check

import {
  earlierBlock, type Look, readReviewerMemory, replyAuthorsOf, type ReviewerMemory,
  type ReviewerPort, type ReviewState, writeReviewerMemory,
} from "./reviewer-port.ts";
import { log, messageOf, update } from "./pool-state.ts";
import { onlyApprovalRed } from "./pool-approval-coverage.ts";
import { recordStart } from "./reviewer-restarts.ts";
import { REVIEW_LEASE_MS } from "../ticket-port/review-claim.ts";
import { type Entry } from "./queue/queue-entries-and-outcomes.ts";
import {
  holdsReview, recordOutcomeRun, reviewEndOf, reviewTurnsAfter, type SeenReview,
} from "./outcomes/review-end.ts";
import { reviewerTurns } from "./outcomes/reviewer-tokens.ts";
import { appendOutcomeSaying } from "./outcomes/append-record.ts";
import { type PoolContext } from "./pool-context.ts";
import { pullsOf } from "./board-view/view-types-and-filters.ts";
import { pullLabel } from "./board-view/pull-label.ts";
import { parsePull } from "./board-view/pull-url.ts";
import { type Wait, waitKept } from "./host-pressure/pool-fit.ts";
import { ticketRunKeys } from "./host-pressure/run-keys.ts";
import { runUnitName } from "./run-scope/scope.ts";
import { herdrStartRefusalReason } from "../herdr-agents.ts";
import { closedWorkLines, closedWorkOf } from "./closed-work-account.ts";
import { ticketDir } from "./ticket-paths.ts";
import { doneWhenOf } from "./done-when.ts";
import { partialLineOf, partialStepOf } from "./board-view/plan-steps.ts";
import { closingWordOf, leavesTicketOpen, type Sibling } from "./closing-word.ts";
import { decisionsOf } from "./ticket-decisions.ts";
import { planDecisions, planStepSection } from "./pool-ticket-text.ts";
import { refreshTicketText } from "./pool-held-text.ts";
import { escalationList } from "./escalation.ts";
import { decisionAskedOf, heldBy, refusedNotConvincedSince } from "./pool-standoff.ts";
import { isRereviewComment } from "./standoff-words.ts";
import type { Reply } from "../plugins/contracts/code-host.ts";
import type { ReviewBrief, ReviewClosing, ReviewerReply } from "../plugins/contracts/reviewer.ts";
import type { PullState } from "./source.ts";
import { attempt } from "../lib/attempt.ts";
import { withoutKeys } from "../lib/without-keys.ts";
import { startsOnFallback } from "./reviewer-stall/record.ts";

/**
 * What a start of a reviewer answered: the refusal that started none (null when there is none), the expired claim it took over (null when it took none), and why the head's claim could not be written
 * (A11-172; absent when it could): with a refusal the claim is why nothing started, and without one the reviewer started with no claim, because no other instance is seen.
 */
export type StartAnswer = Readonly<{ refusal: string | null; tookOver: string | null; unclaimed?: string; skipped?: NoRestart; label?: string }>;

/**
 * Why a fresh reviewer was not started after all (A11-519), read again right before the start: its reviewer is `working` again, the pull request could not be read afresh (`unread`), its head `moved`, a review at the head
 * was `posted` meanwhile, or, for a caller that asks, the reviewer's verdict `file` is there now. Nothing is owed a fresh reviewer in any of them, now. `fit` is the one refusal of any start, not only a fresh one: the host has no room for a reviewer now (HEY-143), and a later look asks again.
 */
export type NoRestart = "working" | "unread" | "moved" | "posted" | "file" | "fit";

/** How a start is recorded: the set that holds its `url@head` before the start, the key `reviewerDropped` keeps it under when it is un-recorded, what it is called in a log line, the pull request body it starts with (its look, A11-235), and whether a refusal of herdr's is counted toward asking a person: the sweep that only starts first reviews early (A11-306) does not count, so the count stays the one per full sweep it was (A11-241). */
export type StartKind = Readonly<{ recorded: Set<string>; droppedKey: (key: string) => string; says: string; brief: ReviewBrief; adopts: boolean; body: string; counts: boolean; restarts?: true; standsIn?: true }>;

/** How soon after the required checks go green a head with no review is to have its reviewer started (A11-306): the idle gaps of 9 to 22 minutes between a green head and a review were measured on 2026-10-26. */
export const REVIEW_START_LIMIT_MS = 2 * 60_000;

/**
 * One pull request at its head, in the pool that reviews it. `replaces` is set for a start that stands in for a reviewer just retired: one the host has no room for is kept as owed (HEY-143), since nothing else would ask for it again. `fresh` is set
 * for the fresh re-review of a verdict's cycle (HEY-145): the cycle asks again for one the host has no room for, and `counts` says whether herdr's refusal of it counts. `standsIn` is set for a re-review briefed as the one before it was,
 * which keeps that one's look.
 */
export type ReviewedHead = Readonly<{ ctx: PoolContext; reviewer: ReviewerPort; url: string; state: ReviewState; replaces?: true; fresh?: Readonly<{ counts: boolean }>; standsIn?: true }>;

/**
 * Whether the verdict of the head of `state`, the pull request at `url`, is refused over the block of `reviewer` at an earlier commit (HEY-250), recorded already (`refusedOver`) or still only in the door's copy of a reviewer that has ended, in the
 * pool `ctx`. Posting it again, or starting another reviewer, would be refused the same way. A block that is dismissed ends it. No attempt can post it, so the caller keeps none, one an older board scheduled included.
 */
export async function isRefusedOverEarlier({ ctx, reviewer, url, state }: ReviewedHead): Promise<boolean> {
  const look = ctx.reviewerMemory.looks.get(`${url}@${state.head}`);
  if (look === undefined || earlierBlock(state.reviews, state.head) === null) return false;
  if (look.refusedOver !== undefined) return true;
  const ref = { pr: url, head: state.head };
  return await reviewer.settled(ref) !== "working" && refusedNotConvincedSince(reviewer, ref, look.at);
}

/**
 * A look taken while no run held the pull request knows no Decisions to tell a person's answer from (HEY-82): when the head of `state` has a decision asked over it, its look, in the pool `ctx`, takes them as the ticket of the run that now holds `url`
 * first reads.
 */
export function keepFirstDecisions(ctx: PoolContext, url: string, state: ReviewState): void {
  const key = `${url}@${state.head}`;
  const look = ctx.reviewerMemory.looks.get(key);
  const held = heldBy(ctx, url);
  if (look === undefined || look.decisions !== undefined) return;
  if (held === undefined || decisionAskedOf(ctx, url, state) === null) return;
  ctx.reviewerMemory.looks.set(key, { ...look, decisions: decisionsOf(held.ticket.description) ?? "" });
  rememberReviewers(ctx);
}

/** What the re-reviewer of the head of `on` is prompted with: the ticket's brief, and what its start was told had `answered` the review. */
export async function promptAgain({ ctx, url, state }: ReviewedHead, answered: ReviewBrief["rereview"]): Promise<ReviewBrief> {
  return { ...await briefOf(ctx, url, state), ...(answered === undefined ? {} : { rereview: answered }) };
}

/**
 * The pull request's replies to the review after `since`, as a re-review quotes them, or null when they could not be read. The board's own record of a refused re-review is a comment of its account, and answers nothing (A11-290).
 *
 * @param on the pull request's address and head, in the pool `ctx`
 * @param since the time the replies must be newer than
 */
export async function repliesToQuote(on: ReviewedHead, since: number): Promise<readonly ReviewerReply[] | null> {
  const { ctx, url, state } = on;
  const replies = await repliesAfter(ctx, url, `${url}@${state.head}`, since);
  return replies?.filter(({ text }) => !isRereviewComment(text)).map(({ author, url: where, text }) => ({ author, url: where, text })) ?? null;
}

/**
 * The replies to the reviewer's block, posted after it by the board's own account or a person the org declares (`replyAuthorsOf`), or null when they could not be asked: the account the board acts
 * as cannot be read, or the code host does not answer. Null is never "no reply", so the head is asked about again on the next look; it is said once.
 */
export async function repliesAfter(ctx: PoolContext, url: string, key: string, since: number): Promise<readonly Reply[] | null> {
  const { codeHost, ownLogin, refusedHeads } = ctx;
  const unasked = `${key}#replies`;
  const said = (why: string) => {
    if (refusedHeads.has(unasked)) return;
    refusedHeads.add(unasked);
    log(`${url}: ${why}, so a reply to its review is not looked for; the next look asks again`);
  };
  // A code host of contract 1.1 reads no replies: said once, as an unreadable answer is, and no re-review is asked.
  if (typeof codeHost.readReplies !== "function") {
    said("the code host does not read replies");
    return null;
  }
  ownLogin.value ??= await codeHost.readOwnLogin();
  if (ownLogin.value === null) {
    said("the account the board acts as could not be read");
    return null;
  }
  const replies = await codeHost.readReplies(url, { since, authors: replyAuthorsOf(ownLogin.value) });
  if (replies === null) said("its replies could not be read");
  else refusedHeads.delete(unasked);
  return replies;
}

/**
 * The re-review a restart took (HEY-141), started again with what its brief was told had answered the review (`answered`, kept on the head's look).
 *
 * @param on the pool `ctx`, its `reviewer`, and the pull request's `url` and `state`
 * @param answered what had answered the review
 */
export async function rereviewAgain(on: ReviewedHead, answered: NonNullable<ReviewBrief["rereview"]>): Promise<StartAnswer> {
  const { ctx, url, state } = on;
  return startBriefedRereview({ ...on, replaces: true, standsIn: true }, { ...await briefOf(ctx, url, state), rereview: answered });
}

/**
 * What the pool tells a reviewer of the ticket behind `url` (A11-156): the Done-when of the run that holds the pull request, since the reviewer cannot read the tracker, and the ticket's explicit decisions (A11-213), which bind the reviewer ahead of its general rules. Null when no run holds
 * it (one a person opened, or a run since removed) or its ticket has no such section: the reviewer is then told the pull request is the only copy of the contract it has.
 * A pull request whose body says `Partial: step N of M` also carries the step (A11-175), with the plan's section for it when the run that holds the pull request has a plan file with one, else null.
 * It carries the word it names its ticket with (`closing`, A11-274) when its run holds other pull requests, its body names a step, or its `Partial:` line leaves the ticket to do (HEY-140).
 * The ticket is read from the tracker first (HEY-207), so the brief holds what the ticket says now.
 */
export async function briefOf(ctx: PoolContext, url: string, state: ReviewState): Promise<ReviewBrief> {
  const holder = heldBy(ctx, url);
  if (holder !== undefined) await refreshTicketText(ctx, holder.ticket.key);
  const held = heldBy(ctx, url);
  const step = partialStepOf(bodyOf(state));
  const decisions = decisionsOf(held?.ticket.description);
  // The plan's decisions bind the reviewer beside the ticket's (A11-257, contract 1.8), with the escalation list that is the one thing they cannot override.
  const planned = held === undefined ? null : planDecisions(ctx, held.ticket.key);
  // What the ticket's earlier pull requests held when they were closed unmerged: the reviewer cannot read the ticket's folder, so it is handed the list (A11-249).
  const closedWork = held === undefined ? null : closedWorkLines(closedWorkOf(ticketDir(ctx.settings, held.ticket.key)));
  const closing = held === undefined ? null : await closingOf(ctx, url, held, bodyOf(state));
  const approvalOnlyRed = await onlyApprovalRed(ctx, state);
  return {
    doneWhen: doneWhenOf(held?.ticket.description),
    ...(approvalOnlyRed ? { approvalOnlyRed } : {}),
    ...(decisions === null ? {} : { decisions }),
    ...(planned === null ? {} : { planDecisions: planned, escalation: escalationList() }),
    ...(closedWork === null ? {} : { closedWork }),
    ...(step === null ? {} : { step: { ...step, section: held === undefined ? null : planStepSection(ctx, held.ticket.key, step.step) } }),
    ...(closing === null ? {} : { closing }),
  };
}

/**
 * The word the pull request at `url` names its ticket with (A11-274), from its `body`'s `Partial:` line and step and the run's other pull requests: one the run last read merged (`pullStates`) is merged, since that is final, and any other is read from the host now,
 * since an open one may have merged and a closed one reopened since the run's read. Null when the run holds no other and the body names no step and no `Partial:` line that leaves the ticket to do, so the reviewer judges the word as before, and when a sibling's state cannot be read:
 * a word worked out from a guess would be told to the reviewer as a fact.
 */
async function closingOf(ctx: PoolContext, url: string, held: Entry, body: string): Promise<ReviewClosing | null> {
  const others = pullsOf(held).filter((pull) => pull.url !== url);
  const [step, partial] = [partialStepOf(body), partialLineOf(body)];
  if (others.length === 0 && step === null && !leavesTicketOpen(partial)) return null;
  const siblings = await Promise.all(others.map(async (pull) => ({ url: pull.url, state: held.pullStates?.[pull.url] === "merged" ? "merged" as const : await hostStateOf(ctx, pull.url) })));
  const known = siblings.filter((sibling): sibling is Sibling => sibling.state !== null);
  return known.length < siblings.length ? null : closingWordOf({ key: held.ticket.key, step, partial, siblings: known });
}

/** A pull request's state as the host says it now, in the run's words, or null when the host does not say. */
async function hostStateOf(ctx: PoolContext, url: string): Promise<PullState | null> {
  const state = (await ctx.codeHost.readPullState(url))?.toLowerCase();
  return state === "open" || state === "merged" || state === "closed" ? state : null;
}

/** Start a re-review of the head of `on`, its `ctx`, `reviewer`, `url` and `state`, with `brief`. */
export async function startBriefedRereview(on: ReviewedHead, brief: ReviewBrief): Promise<StartAnswer> {
  const { ctx, reviewer, url, state, fresh, standsIn } = on;
  const marks = { ...(fresh === undefined ? {} : { restarts: true as const }), ...(standsIn === undefined ? {} : { standsIn }) };
  const started = await startWith(ctx, reviewer, url, state.head, { recorded: ctx.reviewerRereviewed, droppedKey: rereviewKey, says: "to re-review", brief, adopts: false, body: bodyOf(state), counts: fresh?.counts ?? true, ...marks });
  keepOwed(on, brief, started);
  if (standsIn !== undefined && fresh === undefined && started.label !== undefined) forgetAttempts(ctx, `${url}@${state.head}`);
  return started;
}

/** The pull request body a reviewer reads, as the host gave it; empty when the host gave none. */
export const bodyOf = (state: ReviewState): string => String(state.view.body ?? "");

/**
 * Starts the reviewer for `url` at `head` (A11-119's one start path, and A11-156's re-review by the same path). Recorded BEFORE the start, so an instance stopped while the reviewer starts never
 * starts it again for this head; a refusal un-records it. A first review adopts one herdr already lists for this head, where a re-review has none to adopt. The port claims the head for
 * this instance first (A11-149), so a head another instance holds is refused here. A refusal is said once per `url@head`, so a sweep every few minutes does
 * not repeat it for a pull request that stays red. Each start that went ahead is counted for the restart figure, a restart when `kind` says so (A11-519), and written with the memory, so a restart of the board keeps the hour's count.
 * A reviewer herdr already lists for the head is adopted, and takes nothing more of the host; one to be started waits until it fits it, and is then not recorded as started (HEY-143). `ctx` is the pool and `reviewer` the port it starts it for.
 */
export async function startWith(ctx: PoolContext, reviewer: ReviewerPort, url: string, head: string, kind: StartKind): Promise<StartAnswer> {
  const { reviewerDropped } = ctx;
  const key = `${url}@${head}`;
  const dropped = kind.droppedKey(key);
  const adopted = kind.adopts && await reviewer.live({ pr: url, head });
  if (!adopted && reviewerWait(ctx, url, head) !== null) return { refusal: null, tookOver: null, skipped: "fit" };
  const { recordedBefore, earlierLook } = recordedStartOf(ctx, { url, head, kind });
  reviewerDropped.delete(dropped);
  rememberReviewers(ctx);
  const started = adopted ? null : await reviewer.start({ pr: url, head }, kind.brief, ...(startsOnFallback(ctx.settings.stateDir, key) ? [{ fallback: true as const }] : []));
  const refusal = started !== null && "refusal" in started ? started.refusal : null;
  // Counted before the memory is written, so a restart keeps the count; the card follows it at the end of the look (A11-241).
  const counted = kind.counts && countStartRefusal(ctx, key, refusal);
  if (started === null) {
    if (counted) rememberReviewers(ctx);
    return { refusal: null, tookOver: null };
  }
  if (!("refusal" in started)) return startedCleanOf(ctx, { url, head, started, kind });
  return refusedStartOf(ctx, { url, head, kind, started, recordedBefore, earlierLook });
}

/**
 * The look a start of `head` of `url` records in the pool `ctx` before it starts the reviewer, and what an earlier start left: whether the head was recorded before this one,
 * the look that recorded it, and the look this start writes -- the brief's decisions when a run holds the pull request, the lines of the ticket's Decisions
 * that summoned a re-review (A11-290), and the stand-in a `kind` stands in for (HEY-145).
 */
function recordedStartOf(ctx: PoolContext, { url, head, kind }: Readonly<{ url: string; head: string; kind: StartKind }>): Readonly<{ recordedBefore: boolean; earlierLook: Look | undefined }> {
  const key = `${url}@${head}`;
  const { looks } = ctx.reviewerMemory;
  const recordedBefore = kind.recorded.has(key);
  const earlierLook = looks.get(key);
  kind.recorded.add(key);
  // The decisions a start was briefed with are known only when a run holds the pull request: with none, the brief carries no ticket, and a later change cannot be told from the first sight of them.
  const decisions = heldBy(ctx, url) === undefined ? {} : { decisions: kind.brief.decisions ?? "", plan: kind.brief.planDecisions ?? "" };
  // The lines of the ticket's Decisions that summoned this re-review, kept so that a re-review that stays not convinced after them can be shown to the planner (A11-290).
  const decided = (kind.brief.rereview?.decisions ?? []).filter(({ kind: change }) => change === "added").map(({ text }) => text).join("\n");
  const stoodIn = kind.standsIn === true ? earlierLook : undefined;
  looks.set(key, stoodIn === undefined ? { at: ctx.now(), body: kind.body, ...decisions, ...(decided === "" ? {} : { decided }), ...(kind.brief.rereview === undefined ? {} : { rereview: kind.brief.rereview }) } : standInLook(stoodIn, ctx.now()));
  return { recordedBefore, earlierLook };
}

/**
 * What a start of `head` of `url` the port started with no refusal records in the pool `ctx`, and the answer the look carries: why the reviewer has no claim,
 * kept with the start so the board keeps saying so across a restart (A11-172), the head its seat's reviewer was started for, the seat's keys on the fit,
 * the line the start said, the green gap a fresh head's start asks for, and the taken-over claim (A11-149). `kind` says what was started and how, and
 * `started` is what the port answered for it.
 */
function startedCleanOf(ctx: PoolContext, { url, head, started, kind }: Readonly<{ url: string; head: string; started: Readonly<{ label: string; tookOver?: string; unclaimed?: string }>; kind: StartKind }>): StartAnswer {
  const key = `${url}@${head}`;
  // Why this reviewer has no claim is kept with the start, so the board keeps saying so while it runs, across a restart (A11-172).
  if (started.unclaimed === undefined) ctx.reviewerMemory.unclaimed.delete(key);
  else ctx.reviewerMemory.unclaimed.set(key, started.unclaimed);
  // The port recorded the head its seat's reviewer was started for: written now, so a restart reads that reviewer as live.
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
  if (!refusedHeads.has(dropped)) { refusedHeads.add(dropped); log(started.refusal); }
  return { refusal: started.refusal, tookOver: null, ...withUnclaimed(started.unclaimed) };
}

const withUnclaimed = (reason: string | undefined): { unclaimed?: string } => (reason === undefined ? {} : { unclaimed: reason });

/** The look of a re-review started at `startedAt` that stands in for the one `look` is of: that one's, so what its brief did not tell is still new (HEY-145), less the question the door would not post. PURE. */
const standInLook = (look: Look, startedAt: number): Look => ({ ...withoutKeys(look, "asked", "askedAt", "refusedOver"), startedAt });

/** Why the reviewer of `url` at `head` on the board of `ctx` waits to fit the host, said once for a head, or null when it starts (HEY-143). */
export function reviewerWait(ctx: PoolContext, url: string, head: string): Wait | null {
  const wait = waitKept(ctx, reviewLabel(url), { role: "reviewer", keys: reviewerKeys(ctx, url) });
  const said = `${url}@${head}`;
  if (wait === null || ctx.fit.said.has(said)) return wait;
  ctx.fit.said.add(said);
  log(`${url}: its reviewer at ${head.slice(0, 8)} ${wait.wait}`);
  return wait;
}

/** The keys the peaks of a reviewer of `url` on the board of `ctx` are kept under (HEY-143): its ticket's kind when a run holds the pull request, else its repository's. */
function reviewerKeys(ctx: PoolContext, url: string): string[] {
  const held = heldBy(ctx, url);
  if (held !== undefined) return ticketRunKeys("reviewer", held, Object.keys(ctx.settings.clones));
  return [`run:reviewer:${parsePull(url)?.repo ?? "unknown"}`];
}

/** What the wait of a reviewer of `url` is kept under. PURE. */
export const reviewLabel = (url: string): string => `a review of ${pullLabel(url)}`;

/**
 * Counts a start that came to `refusal` for `key` (`url@head`), or clears the count when it started (`refusal` null) (A11-241). Only herdr's own refusal to start an agent counts (`herdrStartRefusalReason`): any other refusal
 * is something else in the way, and ends the run of herdr's. The same reason as last time adds one; a different reason starts again at 1. Returns whether the memory changed, for the caller to write.
 */
function countStartRefusal(ctx: PoolContext, key: string, refusal: string | null): boolean {
  const { refusals } = ctx.reviewerMemory;
  const reason = refusal === null ? null : herdrStartRefusalReason(refusal);
  if (reason === null) return refusals.delete(key);
  const before = refusals.get(key);
  refusals.set(key, { reason, count: before?.reason === reason ? before.count + 1 : 1 });
  return true;
}

/** Says how long after its checks were first read green a head's reviewer started, and that it was late when it was past {@link REVIEW_START_LIMIT_MS}, so the idle gaps show in the log (A11-306). Forgets the head's green. */
function sayGreenGap(ctx: PoolContext, url: string, head: string, key: string): void {
  const seen = ctx.greenSeen.get(key);
  ctx.greenSeen.delete(key);
  if (seen === undefined) return;
  const gap = ctx.now() - seen;
  log(`${url}: the reviewer started ${Math.round(gap / 1000)} s after the checks of ${head.slice(0, 8)} were first read green${gap > REVIEW_START_LIMIT_MS ? `, later than the ${REVIEW_START_LIMIT_MS / 60_000} minutes it is to start within` : ""}`);
}

/** Forgets, in the pool `ctx`, the attempts made at the verdict of the head `key`: a reviewer started by hand or by the board in place of another counts its own (HEY-145). */
export function forgetAttempts(ctx: PoolContext, key: string): void {
  if (ctx.reviewerReposts.delete(key)) rememberReviewers(ctx);
}

/** Keep in `ctx` the `brief` of a re-review that `replaces` a retired reviewer of `url`, and is no cycle's `fresh` one, while the host has no room for it, and forget it once the start for the head of `state` is started or refused; `skipped` is why it was not tried (HEY-143). */
function keepOwed({ ctx, url, state, replaces, fresh }: ReviewedHead, brief: ReviewBrief, { skipped }: StartAnswer): void {
  const key = `${url}@${state.head}`;
  if (skipped !== "fit") ctx.fit.owed.delete(key);
  else if (replaces === true && fresh === undefined) ctx.fit.owed.set(key, brief);
}

/**
 * Adds the review the board sees to the outcome record of the run that holds its pull request, with the reviewer's Codex tokens since that pull request's review before it, and appends the
 * record (A11-430). A run with no record yet, or one that holds this review already, is left alone before any session is read, so each look of a reviewed head costs nothing more.
 */
export async function recordReview(ctx: PoolContext, seen: SeenReview): Promise<void> {
  const held = heldBy(ctx, seen.pr);
  if (held?.outcomeRun === undefined || holdsReview(held.outcomeRun, seen)) return;
  const label = [...ctx.reviewerMemory.heads].find(([, head]) => head === seen.head)?.[0];
  const read = label === undefined
    ? { unreadable: `the board holds no reviewer seat for ${seen.pr} at ${seen.head.slice(0, 8)}` }
    : await reviewerTurns({ dir: ctx.codexSessions, label, after: reviewTurnsAfter(held.outcomeRun, seen.pr), now: ctx.now() });
  // Read again after the sessions were read: the loop ran meanwhile, and a round may have ended and grown the run.
  const entry = ctx.store.get().entries.find(({ ticket }) => ticket.key === held.ticket.key);
  const ended = entry === undefined ? null : reviewEndOf(entry, seen, read, ctx.now());
  if (entry === undefined || ended === null) return;
  update(ctx, (queue) => recordOutcomeRun(queue, entry.ticket.key, ended.outcomeRun));
  if ("unreadable" in read) log(`${entry.ticket.key}: the reviewer's tokens for its review of ${seen.pr} could not be read: ${read.unreadable}`);
  appendOutcomeSaying(ctx.settings.stateDir, ended.record);
}

/**
 * The reviewers of pull requests that have merged or closed, and of the verdicts still awaiting a close, asked on the server's own sweep (every
 * `FEEDBACK_MS`), not on `watchFeedback`: a merged run leaves the watch, and a `ticket:review` reviewer has no run at all. Each pull request the pool
 * remembers, and each the session lists, has its state read: a merged or closed one is retired (its workspaces, then its checkout, then what is
 * remembered of it), while an open one is left, and one whose state cannot be read is asked again next sweep.
 */
export async function releaseReviewers(ctx: PoolContext): Promise<void> {
  const { closing, codeHost, reviewer, reviewerRereviewed, reviewerStarted } = ctx;
  if (reviewer === undefined) return;
  for (const [key, ref] of [...closing]) {
    const answer = await reviewer.close(ref);
    if ("refusal" in answer) log(answer.refusal);
    if ("refusal" in answer || answer.state !== "busy") closing.delete(key);
  }
  // A pull request whose head carries an approval (A11-482) is retired too, so what is remembered of it goes when it merges.
  const pulls = new Set([...reviewerStarted, ...reviewerRereviewed, ...ctx.reviewerMemory.carried.keys()].map((key) => key.slice(0, key.lastIndexOf("@"))));
  for (const url of await reviewer.listedPulls()) pulls.add(url);
  for (const url of pulls) {
    const state = await codeHost.readPullState(url);
    if (state === null) {
      log(`${url}: its state could not be read, so its reviewer is kept; the next sweep asks again`);
      continue;
    }
    if (state === "OPEN") continue;
    const answer = await reviewer.retire(url);
    if ("refusal" in answer) {
      log(answer.refusal);
      continue;
    }
    if (answer.report !== null) log(answer.report);
    // Forgotten only now that its workspaces and its checkout are gone: until then the next sweep retries it.
    forgetPull(ctx, url);
  }
}

/**
 * Drops what the pool remembers of a pull request: its `url@head` keys (started, resumed, re-posts, re-reviewed, looks, carried approvals) and any verdict still awaiting its close.
 */
export function forgetPull(ctx: PoolContext, url: string): void {
  const { closing, reviewerDropped, reviewerReposts, reviewerRereviewed, reviewerResumed, reviewerStarted } = ctx;
  const ofPull = (key: string) => key.startsWith(`${url}@`);
  [...reviewerStarted, ...reviewerResumed, ...reviewerReposts.keys(), ...reviewerRereviewed].forEach((key) => {
    if (ofPull(key)) {
      if (reviewerStarted.has(key)) reviewerDropped.add(key);
      if (reviewerRereviewed.has(key)) reviewerDropped.add(rereviewKey(key));
      reviewerStarted.delete(key);
      ctx.reviewerMemory.unclaimed.delete(key);
      ctx.reviewerMemory.looks.delete(key);
      reviewerResumed.delete(key);
      reviewerReposts.delete(key);
      reviewerRereviewed.delete(key);
    }
  });
  for (const key of [...closing.keys()]) if (ofPull(key)) closing.delete(key);
  for (const key of [...ctx.reviewerMemory.carried.keys()]) if (ofPull(key)) ctx.reviewerMemory.carried.delete(key);
  rememberReviewers(ctx);
}

/** Writes what the reviewers remember. A file that cannot be written is said, and the reviewers carry on for this run. */
export const rememberReviewers = (ctx: PoolContext): void => {
  const { reviewerFile, reviewerMemory, reviewerOn } = ctx;
  if (!reviewerOn) return;
  // Taken in before the write, since `ticket:review` may have recorded a start since this pool last read the file: a write of the pool's copy alone would
  // drop it, and the pool would then start a second reviewer on that head.
  adoptRememberedReviewers(ctx);
  const written = attempt(() => writeReviewerMemory(reviewerFile, reviewerMemory));
  if (!written.ok) log(`${reviewerFile} cannot be written, so a restart may start a reviewer again: ${messageOf(written.error)}`);
};

/** Takes in what the reviewer memory file says and the pool does not: a start `ticket:review` made, its `url@head` and its seat's head (A11-119). */
export function adoptRememberedReviewers(ctx: PoolContext): void {
  const { reviewerDropped, reviewerFile, reviewerMemory, reviewerRereviewed } = ctx;
  const { memory } = readReviewerMemory(reviewerFile);
  adoptStartedHeads(ctx, memory);
  for (const key of memory.rereviewed) if (!reviewerDropped.has(rereviewKey(key))) reviewerRereviewed.add(key);
  for (const [label, head] of memory.heads) reviewerMemory.heads.set(label, head);
  // The latest sighting of each instance, from the pool's copy or the file's: `ticket:review` may have seen a second instance since this pool last wrote. One past the lease says nothing now, so it is
  // neither taken in nor kept (A11-172).
  for (const [instance, at] of memory.seen) reviewerMemory.seen.set(instance, Math.max(at, reviewerMemory.seen.get(instance) ?? at));
  for (const [instance, at] of reviewerMemory.seen) if (ctx.now() - at >= REVIEW_LEASE_MS) reviewerMemory.seen.delete(instance);
  adoptUnclaimed(ctx, memory);
}

/** The key under which a dropped re-review is kept in `reviewerDropped`, which keys a first start by `url@head` alone: the two are dropped apart. */
const rereviewKey = (key: string): string => `${key}#rereview`;

/**
 * Takes in the heads `memory` says `ticket:review` started that the pool `ctx` did not: each becomes started, with its look, unless the pool dropped it
 * or had already started it (A11-235).
 */
function adoptStartedHeads(ctx: PoolContext, memory: ReviewerMemory): void {
  const { reviewerDropped, reviewerStarted, reviewerMemory } = ctx;
  // A head the pool did not know is one `ticket:review` started: its look is taken in with it. For a head the pool holds, its own look is the newer, and one it un-recorded after a refused start is not brought back (A11-235).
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
  // Why a start `ticket:review` made has no claim, for the heads still started.
  for (const [key, reason] of memory.unclaimed) if (reviewerStarted.has(key) && !reviewerMemory.unclaimed.has(key)) reviewerMemory.unclaimed.set(key, reason);
}
