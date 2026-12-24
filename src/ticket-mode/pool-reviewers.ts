// @ts-check

import { readFileSync } from "node:fs";
import { answerableReview, type Blocked, decisionVerdict, earlierBlock, earlierReviewWord, type Look, readReviewerMemory, replyAuthorsOf, type Repost, reviewerLogin, reviewedRepositoriesOf, type ReviewerMemory, type ReviewerPort, type ReviewState, newestReviewOn, mayBeAnswered, reviewPostedAt, reviewVerdict, splitHeadKey, reviewWordAt, standingBlock, startOfLook, warmOrigins, writeReviewerMemory } from "./reviewer-port.ts";
import { log, messageOf, update } from "./pool-state.ts";
import { claimWaitsHeardBy, goingOnWhileClaimsWait, NEXT_TRY_WORDS, type TakeLook } from "./claim-retry.ts";
import { onlyApprovalRed, rerunCoveredRefusal, startedOnApprovalRedWords } from "./pool-approval-coverage.ts";
import { recordStart } from "./reviewer-restarts.ts";
import { REVIEW_LEASE_MS } from "../ticket-port/review-claim.ts";
import { type Entry, type Queue } from "./queue/queue-entries-and-outcomes.ts";
import { recordVerdictNotPosted, roundsLeft } from "./queue/queue-transitions.ts";
import { holdsReview, recordOutcomeRun, reviewEndOf, reviewTurnsAfter, type SeenReview } from "./outcomes/review-end.ts";
import { reviewerTurns } from "./outcomes/reviewer-tokens.ts";
import { appendOutcomeSaying } from "./outcomes/append-record.ts";
import { recordReviewerRefusal } from "./queue/queue-reviewer-refusal.ts";
import { bodyAnswersBlock, countRereview, logRereview, rereviewAtCap, mayRereview, mayRereviewDecision } from "./queue/queue-rereview.ts";
import { answersSince, loadAnswers, MAX_RESULT_CHARS, sessionAnswersPath } from "./session-answers.ts";
import { diffLines } from "./board-view/ticket-change.ts";
import { type PoolContext } from "./pool-context.ts";
import { AWAITING_PERSON_LINE, claimWarning, NOT_READ_LINE, type PullRead, pullReviewText, REVIEWER_OFF_LINE } from "./board-view/pull-review-state.ts";
import { boardPullsOf } from "./kept-pulls.ts";
import { pullsOf } from "./board-view/view-types-and-filters.ts";
import { pullLabel } from "./board-view/pull-label.ts";
import { parsePull, repositorySlugOf, samePull } from "./board-view/pull-url.ts";
import { holdingClaim, type Wait, waitKept } from "./host-pressure/pool-fit.ts";
import { ticketRunKeys } from "./host-pressure/run-keys.ts";
import { runUnitName } from "./run-scope/scope.ts";
import { herdrStartRefusalReason } from "../herdr-agents.ts";
import { redactForLog } from "./pane-redact.ts";
import { closedWorkLines, closedWorkOf } from "./closed-work-account.ts";
import { ticketDir } from "./ticket-paths.ts";
import { contractOf } from "./done-when.ts";
import { partialLineOf, partialStepOf } from "./board-view/plan-steps.ts";
import { judgedStepOf } from "./judged-step.ts";
import { closingWordOf, leavesTicketOpen, type Sibling } from "./closing-word.ts";
import { decisionsOf, hasDecisionsSection, unsupportedClaims } from "./ticket-decisions.ts";
import { isPlanUnreadable, planDecisions, planStepSection } from "./pool-ticket-text.ts";
import { refreshTicketText } from "./pool-held-text.ts";
import { escalationList } from "./escalation.ts";
import { decisionAskedOf, heldBy, recordRefusedRereview, refusedNotConvincedSince } from "./pool-standoff.ts";
import { fileWrittenSince, type UnpostedRereview, unpostedRereviewOf } from "./pool-rereview-unposted.ts";
import { reviewVerdict as verdictOfText } from "../review/review-verdict.ts";
import { isRereviewComment, asksNothingOfReviewer } from "./standoff-words.ts";
import { carryEqualPatchApproval } from "./pool-equal-patch.ts";
import type { Reply, Review } from "../plugins/contracts/code-host.ts";
import type { StartHow } from "../plugins/contracts/reviewer.ts";
import type { ReviewBlock, ReviewBodyLine, ReviewBrief, ReviewClosing, ReviewerDialog, ReviewerRef, ReviewerReply, ReviewStep } from "../plugins/contracts/reviewer.ts";
import type { PullState } from "./source.ts";
import { attempt } from "../lib/attempt.ts";
import { withoutKeys } from "../lib/without-keys.ts";
import { startsOnFallback } from "./reviewer-stall/record.ts";
import { acceptanceRoundLine, blockedFrom, blockedLine, couldNotRun, REVIEW_BLOCKED_PREFIX } from "./review-blocks/block.ts";
import { errorLine } from "./error-line.ts";

/**
 * The attempts the pool makes to post a reviewer's verdict that is not on its pull request, per head (A11-83): a re-post of the verdict file, or the
 * one prompt to a reviewer that ended without a file. Past them the failure is said on the run, and nothing is posted again: a review cannot be taken back.
 */
export const MAX_REPOST_ATTEMPTS = 3;

/** What a run says when its reviewer ended without writing a verdict file for its head (A11-83). */
const NO_VERDICT_FILE = "the reviewer ended without writing a verdict file";

/** What a run says of a head the pool gave up on with no reason recorded. */
const NOT_ON_PULL = "the verdict is not on the pull request";

/**
 * Writes what the reviewers remember, after taking in what `ticket:review` recorded since the pool last read the file: a write of the pool's copy alone would drop it, and the pool would then start a second reviewer on that head. A file that cannot be written is said, and the reviewers carry on for this run.
 * @param ctx the pool
 */
export const rememberReviewers = (ctx: PoolContext): void => {
  const { reviewerFile, reviewerMemory, reviewerOn } = ctx;
  if (!reviewerOn) return;
  adoptRememberedReviewers(ctx);
  const written = attempt(() => writeReviewerMemory(reviewerFile, reviewerMemory));
  if (written.ok) keepFileHeads(ctx, reviewerMemory.heads);
  else log(`${reviewerFile} cannot be written, so a restart may start a reviewer again: ${messageOf(written.error)}`);
};

/**
 * How long after the pool gives up on a head's verdict it starts the cycle again with a fresh reviewer (A11-485): the arm bot's re-ask interval, and well inside the thirty minutes after which an unmoved wait
 * fires `unrouted-human-wait`. A missing review is no item of the escalation list, so no person is waited on for it: the pool retries for as long as the head is the pull request's and the pull request is open.
 */
export const VERDICT_RETRY_MS = 15 * 60_000;

/**
 * The line a run says for a head whose verdict is not posted, with the time the pool next starts a fresh reviewer for it (UTC), when one is scheduled. PURE.
 * @param reason why the verdict is not posted
 * @param retryAt when the pool next starts a fresh reviewer, in milliseconds, when one is scheduled
 */
const unpostedLine = (reason: string, retryAt?: number): string =>
  `verdict not posted: ${reason}${retryAt === undefined ? "" : `; the pool starts a fresh reviewer for it at ${new Date(retryAt).toISOString().slice(11, 16)} UTC`}`;

/** The most replies a re-review's prompt quotes, the newest: the prompt is one argument of one herdr call, and a head with a long thread must still be asked. */
const MAX_REPLIES_QUOTED = 10;

/** Who a re-review is told wrote what the person's session answered (HEY-100). */
const SESSION_AUTHOR = "the person's session";

/** The most of a session ask a re-review quotes, so a long one does not push its answer past {@link MAX_RESULT_CHARS}. */
const MAX_ASK_QUOTED = 1000;

/**
 * The key under which a dropped re-review is kept in `reviewerDropped`, which keys a first start by `url@head` alone: the two are dropped apart.
 * @param key the `url@head` the re-review is kept under, as a first start keys it
 */
const rereviewKey = (key: string): string => `${key}#rereview`;

/**
 * What a start of a reviewer answered: the refusal that started none (null when there is none), the expired claim it took over (null when it took none), and why the head's claim could not be written
 * (A11-172; absent when it could): with a refusal the claim is why nothing started, and without one the reviewer started with no claim, because no other instance is seen.
 */
type StartAnswer = Readonly<{ refusal: string | null; tookOver: string | null; unclaimed?: string; skipped?: NoRestart; label?: string }>;

/**
 * Why a fresh reviewer was not started after all (A11-519), read again right before the start: its reviewer is `working` again, the pull request could not be read afresh (`unread`), its head `moved`, a review at the head
 * was `posted` meanwhile, or, for a caller that asks, the reviewer's verdict `file` is there now. Nothing is owed a fresh reviewer in any of them, now. `review-blocked` is a head whose reviewer said it can give no verdict (HEY-275): only a restart asked for, or a new commit, starts another. `fit` is the one refusal of any start, not only a fresh one: the host has no room for a reviewer now (HEY-143), and a later look asks again.
 */
type NoRestart = "working" | "unread" | "moved" | "posted" | "file" | "fit" | "review-blocked";

/** A dialog a reviewer is stopped on (A11-496): its first line, and whether one fresh reviewer may be tried in its place. */
type StuckDialog = Readonly<{ first: string; restart: boolean }>;

/**
 * The pull request body a reviewer reads, as the host gave it; empty when the host gave none.
 * @param state the pull request's review state, as the host gave it
 */
const bodyOf = (state: ReviewState): string => String(state.view.body ?? "");

/** How many refusals in a row, for the same reason, ask a person (A11-241): the first is said on the pull request's own line, the second is Needs you. */
const REFUSED_TWICE = 2;

/** How a start is recorded: the set that holds its `url@head` before the start, the key `reviewerDropped` keeps it under when it is un-recorded, what it is called in a log line, the pull request body it starts with (its look, A11-235), and whether a refusal of herdr's is counted toward asking a person: the sweep that only starts first reviews early (A11-306) does not count, so the count stays the one per full sweep it was (A11-241). */
type StartKind = Readonly<{ recorded: Set<string>; droppedKey: (key: string) => string; says: string; brief: ReviewBrief; adopts: boolean; body: string; counts: boolean; restarts?: true; standsIn?: true }>;

/**
 * What a cycle of attempts at a head's verdict is after: a first review's, or a re-review's, whose head already carries the review it answers (HEY-145). `posted` says whether that verdict is among the reviews, `fileOf` is the verdict file
 * that may be posted for it, `brief` is what a prompt says, `startFresh` starts a new reviewer for it, looking again first, and `handedOver` says another path owns the head now. `since` marks a re-review's repost record as its own.
 */
type VerdictCycle = Readonly<{
  port: ReviewerPort; url: string; state: ReviewState; since?: number;
  posted: (reviews: ReviewState["reviews"]) => boolean; fileOf: () => string | null; brief: () => Promise<ReviewBrief>; handedOver: () => boolean;
  startFresh: (how: FreshStart) => Promise<StartAnswer>;
}>;

/** What a cycle asks of a fresh start: whether herdr's refusal of it `counts`, and a last look of its own (`stillOwed`). */
type FreshStart = Readonly<{ counts: boolean; stillOwed?: () => boolean }>;

const withUnclaimed = (reason: string | undefined): { unclaimed?: string } => (reason === undefined ? {} : { unclaimed: reason });

/** How soon after the required checks go green a head with no review is to have its reviewer started (A11-306): the idle gaps of 9 to 22 minutes between a green head and a review were measured on 2026-10-26. */
export const REVIEW_START_LIMIT_MS = 2 * 60_000;

/**
 * The first review of a head: recorded in `reviewerStarted`, under the key `reviewerDropped` has always held it by.
 * @param ctx the pool
 * @param url the pull request's address
 * @param state the pull request's review state, as read
 */
const firstReviewKind = async (ctx: PoolContext, url: string, state: ReviewState): Promise<Omit<StartKind, "counts">> =>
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
const changedLines = (before: string, after: string): ReviewBodyLine[] =>
  diffLines(before.trim(), after.trim()).flatMap(({ kind, text }): ReviewBodyLine[] => (kind === "same" || text.trim() === "" ? [] : [{ kind, text }]));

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

/** What has answered a review beside the pull request's replies: the lines of the description, of the ticket's Decisions and of the plan's that changed, and what the person's session answered. */
type AnsweredBy = Readonly<{ changed: readonly ReviewBodyLine[]; decided: readonly ReviewBodyLine[]; amended: readonly ReviewBodyLine[]; session: readonly ReviewerReply[] }>;

/**
 * One pull request at its head, in the pool that reviews it. `replaces` is set for a start that stands in for a reviewer just retired: one the host has no room for is kept as owed (HEY-143), since nothing else would ask for it again. `fresh` is set
 * for the fresh re-review of a verdict's cycle (HEY-145): the cycle asks again for one the host has no room for, and `counts` says whether herdr's refusal of it counts. `standsIn` is set for a re-review briefed as the one before it was,
 * which keeps that one's look.
 */
export type ReviewedHead = Readonly<{ ctx: PoolContext; reviewer: ReviewerPort; url: string; state: ReviewState; replaces?: true; fresh?: Readonly<{ counts: boolean }>; standsIn?: true }>;

/** What answered a review, as a re-review's brief carries it: {@link AnsweredBy}, the pull request's replies, and whether the review was a request for a decision. */
type Answers = AnsweredBy & Readonly<{ replies: readonly ReviewerReply[]; askedDecision: boolean }>;

/** The reviews whose sessions are being read, by pool: a look that comes meanwhile does not read them again. */
const recordingReviews = new WeakMap<PoolContext, Set<string>>();

/** The records of reviews under way, of every pool: nothing waits for one but {@link reviewsRecorded}. */
const reviewRecords = new Set<Promise<void>>();

/** Settles once the reviews being recorded now are on their records (HEY-341): for a test, which must not remove a pool's state folder while one is still to be written there. */
export const reviewsRecorded = (): Promise<unknown> => Promise.all(reviewRecords);

/** The prefix of the `refusedHeads` key under which a claim problem is said, by its reason (A11-172). A reason is not a `url@head`, so no head's key can clash with it. */
const CLAIM_PROBLEM = "claim:";

/**
 * Whether a reviewer was started for the head of `state`, has stopped working, and `state` shows no review on the head.
 * @param ctx the pool
 * @param reviewer the reviewer port
 * @param url the pull request's address
 * @param state the pull request's review state, as read
 */
const endedWithoutReview = async (ctx: PoolContext, reviewer: ReviewerPort, url: string, state: ReviewState): Promise<boolean> =>
  ctx.reviewerStarted.has(`${url}@${state.head}`) && await reviewer.settled({ pr: url, head: state.head }) !== "working" && !reviewPostedAt(state.reviews, state.head);

/** The looks under way, by pull request: a pull request is looked at by one sweep at a time (A11-356). */
const LOOKING = new WeakMap<PoolContext, Map<string, Promise<unknown>>>();

/**
 * The reviewer for each open pull request of a watched run, when the machine starts one (`reviewPull`): the first `not-convinced` verdict on each head asks
 * the worker to answer it (`reviewerResumed`). Returns the lines a round's brief says it answers, and none for `convinced` or a head with no verdict yet.
 * A reviewer that ended without its verdict on the pull request is looked at first (`unpostedVerdict`), so a reviewer started in this watch is not judged
 * before it has begun. The run records what is still not posted (`verdictNotPosted`), and that is cleared once every pull request has its verdict.
 * @param ctx the pool
 * @param entry the run that holds the watched pull requests
 * @param urls the watched pull requests' addresses
 */
export async function reviewerLines(ctx: PoolContext, entry: Entry, urls: readonly string[]): Promise<string[]> {
  const { reviewer } = ctx;
  if (reviewer === undefined) return [];
  const lines: string[] = [];
  const unposted: UnpostedLine[] = [];
  for (const url of urls) {
    const pulled = await reviewPull(ctx, reviewer, url);
    if (pulled === null) {
      log(`${url}: its reviewer could not be checked, the next watch asks again`);
      continue;
    }
    const { state, unposted: said } = pulled;
    const key = `${url}@${state.head}`;
    if (said !== null) unposted.push({ said, retryAt: ctx.reviewerReposts.get(key)?.retryAt, blocked: isReviewBlocked(ctx, url, state.head) });
    lines.push(...verdictLines(ctx, url, state));
  }
  const { said, retryAt } = notPostedOf(unposted);
  if (said !== entry.verdictNotPosted || retryAt !== entry.verdictRetryAt) {
    if (said !== undefined && said !== entry.verdictNotPosted) log(`${entry.ticket.key}: ${said}`);
    update(ctx, (queue) => recordVerdictNotPosted(queue, entry.ticket.key, { reason: said, retryAt }));
  }
  return lines;
}

/**
 * The lines {@link reviewerLines} would answer for the pull requests at `urls`, with no look at their reviewers (HEY-287): the attempts to post a verdict are counted by look, so the looks stay the timed watch's.
 * @param ctx the pool
 * @param urls the pull requests' addresses
 */
export async function hintedReviewerLines(ctx: PoolContext, urls: readonly string[]): Promise<string[]> {
  if (ctx.reviewer === undefined) return [];
  const lines: string[] = [];
  for (const url of urls) {
    const state = await ctx.codeHost.readReviewState(url);
    if (state !== null) lines.push(...verdictLines(ctx, url, state));
  }
  return lines;
}

/**
 * What a round answers of the reviewer's word on the head of `state`: a change it asks of the description, and requested changes, each once.
 * @param ctx the pool
 * @param url the pull request's address
 * @param state what the code host says of it
 */
function verdictLines(ctx: PoolContext, url: string, state: ReviewState): string[] {
  const key = `${url}@${state.head}`;
  const mend = askToMendAcceptance(ctx, url, key);
  if (reviewVerdict(state.reviews, state.head) !== "not-convinced" || ctx.reviewerResumed.has(key)) return mend;
  ctx.reviewerResumed.add(key);
  rememberReviewers(ctx);
  return [...mend, `${reviewerLogin()} requested changes on ${url} at ${state.head}: fix what its review found, then push.`];
}

/** What a run says of one pull request whose verdict is not posted, when the pool tries again, and whether its review is `blocked` (HEY-275). */
type UnpostedLine = Readonly<{ said: string; retryAt?: number; blocked: boolean }>;

/**
 * What a run says of all its `unposted` verdicts, and the retry it shows. The retry is the run's only when every head it says has one (A11-485): a head with none is waiting on nothing the pool does. A blocked review (HEY-275) has none and is said last, so the line opens as a blocked one only when no other verdict is owed. PURE.
 */
function notPostedOf(unposted: readonly UnpostedLine[]): Readonly<{ said: string | undefined; retryAt: number | undefined }> {
  const owed = unposted.filter(({ blocked }) => !blocked);
  const lines = [...owed, ...unposted.filter(({ blocked }) => blocked)].map(({ said }) => said);
  const retries = owed.flatMap(({ retryAt }) => (retryAt === undefined ? [] : [retryAt]));
  return { said: lines.length > 0 ? lines.join("; ") : undefined, retryAt: retries.length > 0 && retries.length === owed.length ? Math.min(...retries) : undefined };
}

/** What a round asks of the worker of the pull request at `url` whose acceptance stops the review of its head `key` (HEY-275): one line, once for the head, recorded in the pool `ctx` before it is asked; none for a block that is not the acceptance's. */
function askToMendAcceptance(ctx: PoolContext, url: string, key: string): string[] {
  const repost = ctx.reviewerReposts.get(key);
  if (repost?.blocked?.fault !== "acceptance" || repost.blocked.asked !== undefined) return [];
  ctx.reviewerReposts.set(key, { ...repost, blocked: { ...repost.blocked, asked: ctx.now() } });
  rememberReviewers(ctx);
  return [acceptanceRoundLine(url, repost.blocked)];
}

/** Whether the reviewer of the pull request at `url` said it can give no verdict on `head`, in the pool `ctx`, and nothing has ended that since (HEY-275). */
export const isReviewBlocked = (ctx: PoolContext, url: string, head: string): boolean => ctx.reviewerReposts.get(`${url}@${head}`)?.blocked !== undefined;

/**
 * One open pull request at its current head, as the pool looks at it (A11-119): a posted verdict is remembered, a reviewer that ended without one is looked
 * at (`unpostedVerdict`), a head whose checks have settled green gets its reviewer once (`startFor`), and a posted verdict closes its reviewer. What it
 * read is kept for the board (`pullReads`). Returns the state read and the verdict not posted, or null when GitHub did not say, which the caller says.
 * A wait to fit the host is dropped as the look begins, and whatever still wants a reviewer asks again in it (HEY-143). A head is started once (`reviewerStarted`, recorded before the start), and never when a review is already posted on it.
 * @param ctx the pool
 * @param reviewer the reviewer port it starts the reviewer with
 * @param url the pull request's address
 * @param given the state the last look read (`state`), and whether its start may be early (`early`)
 */
function reviewPull(ctx: PoolContext, reviewer: ReviewerPort, url: string, given: Readonly<{ state?: ReviewState; early?: boolean }> = {}): Promise<Readonly<{ state: ReviewState; unposted: string | null }> | null> {
  return oneLookAtATime(ctx, url, (waited) => lookAt(ctx, reviewer, url, waited ? { ...given, state: undefined } : given));
}

/** {@link reviewPull}, with no other look at the pull request under way. A head with no review gets its first review's verdict seen to, and one with a review posted gets its re-review's (HEY-145). `ctx` is the pool, `reviewer` the reviewer port it starts, `url` the pull request, and `given` the state the last look read, with `early` saying whether its start may be early. */
async function lookAt(ctx: PoolContext, reviewer: ReviewerPort, url: string, given: Readonly<{ state?: ReviewState; early?: boolean }>): Promise<Readonly<{ state: ReviewState; unposted: string | null }> | null> {
  const { pullReads } = ctx;
  restartRefusalsOf(ctx).delete(url);
  const state = await readForLook(ctx, reviewer, url, given.state);
  if (state === null) return null;
  const on: ReviewedHead = { ctx, reviewer, url, state };
  const head = state.head;
  const key = `${url}@${head}`;
  const ref = { pr: url, head };
  ctx.fit.waits.delete(reviewLabel(url));
  forgetEarlierBlocks(ctx, url, key);
  const { carried, posted } = await refusalsOf(on);
  const unposted = await unpostedOf(on, { posted });
  const startable = !posted && !ctx.reviewerStarted.has(key) && (state.settled || await onlyApprovalRed(ctx, state));
  greenSeenOf(on, { posted, startable });
  const first = await firstStartOf(on, { startable, early: given.early });
  await closeAnsweredReviewer(ctx, reviewer, url, state);
  await recordRefusedRereview(ctx, reviewer, url, state, { repliesSince: (since) => repliesAfter(ctx, url, key, since), keepAsk: (text) => keepRefusedAsk(ctx, key, text), markRefusedOver: (commit) => keepRefusedOver(ctx, key, commit) });
  await closeRefusedReviewer(on);
  const started = await startedOf(on, first);
  const tookOver = tookOverOf(started, pullReads.get(url), head);
  const reviewing = await reviewer.live(ref);
  const unclaimed = unclaimedNoteOf(started, reviewing ? ctx.reviewerMemory.unclaimed.get(key) : undefined);
  const dialog = await dialogOf(on, { reviewing, posted });
  keepFirstDecisions(ctx, url, state);
  pullReads.set(url, pullReadOf(on, { reviewing, carried, started, unposted, tookOver, unclaimed, dialog }));
  if (unclaimed !== undefined) sayClaimProblem(ctx, unclaimed);
  showStartRefusals(ctx, url);
  await rerunCoveredRefusal(ctx, url, state);
  return { state, unposted };
}

/**
 * The refusals bookkeeping a look of the head of `on` does before anything else: an equal-patch approval carried for the head stands as its verdict, and a
 * refusal of an earlier head, or of a head whose review is posted unless the reviewer may answer it, is over (HEY-152, HEY-241). An equal-patch approval (a rebase onto main after the pull request below merged) is posted for every rule below, so no reviewer starts and none is owed a verdict. A refusal of a head whose review the reviewer may answer counts, since a re-review may yet be asked for.
 */
async function refusalsOf(on: ReviewedHead): Promise<Readonly<{ carried: boolean; posted: boolean }>> {
  const { ctx, url, state } = on;
  const head = state.head;
  const carried = await carryEqualPatchApproval(ctx, url, state, () => rememberReviewers(ctx));
  const posted = carried || reviewPostedAt(state.reviews, head);
  const needsNoStart = posted && !mayBeAnswered(reviewVerdict(state.reviews, head));
  if (forgetRefusalsExcept(ctx, url, needsNoStart ? null : `${url}@${head}`)) rememberReviewers(ctx);
  return { carried, posted };
}

/**
 * The verdict line a look of the head of `on` leaves unposted: the re-review's own verdict when `posted` says a review stands at the head (HEY-145), and the
 * first review's, started but not yet seen to, when none is and no person's answer is waited on (HEY-82).
 */
async function unpostedOf(on: ReviewedHead, { posted }: Readonly<{ posted: boolean }>): Promise<string | null> {
  const { ctx, url, state } = on;
  if (posted) return rereviewUnpostedLine(on);
  const key = `${url}@${state.head}`;
  if (!ctx.reviewerStarted.has(key) || awaitsAnswer(ctx, url, key)) return null;
  if (!await isRefusedOverEarlier(on)) return unpostedVerdict(ctx, firstReviewCycle(on));
  forgetAttempts(ctx, key);
  return null;
}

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

/** Closes the ended `reviewer` of the head of `state`, the pull request at `url`, once its refusal over an earlier block is recorded in the pool `ctx` (HEY-250): an idle pane holds host room, and no re-review starts while one is live. */
async function closeRefusedReviewer({ ctx, reviewer, url, state }: ReviewedHead): Promise<void> {
  const ref = { pr: url, head: state.head };
  const look = ctx.reviewerMemory.looks.get(`${url}@${state.head}`);
  if (look?.refusedOver === undefined || earlierBlock(state.reviews, state.head) === null) return;
  if (await reviewer.live(ref)) await closeEndedReviewer(reviewer, ref);
}

/** Keeps on the look of the head `key`, in the pool `ctx`, the `commit` of the block its verdict was refused over (HEY-250). */
function keepRefusedOver(ctx: PoolContext, key: string, commit: string): void {
  const look = ctx.reviewerMemory.looks.get(key);
  if (look === undefined) return;
  ctx.reviewerMemory.looks.set(key, { ...look, refusedOver: commit });
  rememberReviewers(ctx);
}

/**
 * The green bookkeeping of a look of the head of `on`: a head `startable` says a reviewer may be started for, once its checks have settled, is noted green,
 * and every other look forgets the head's green unless `posted` says its review is up.
 */
function greenSeenOf(on: ReviewedHead, { posted, startable }: Readonly<{ posted: boolean; startable: boolean }>): void {
  const { ctx, url, state } = on;
  const key = `${url}@${state.head}`;
  if (startable && state.settled) noteGreen(ctx, key);
  else forgetGreen(ctx, url, posted || !state.settled ? null : key);
}

/**
 * The first start a look of the head of `on` makes: a reviewer for a head `startable` says no review has been seen to yet, and only while the pull request
 * still reads open -- early when `early` says so -- and the line that a head started while its checks are still red was started.
 */
async function firstStartOf(on: ReviewedHead, { startable, early }: Readonly<{ startable: boolean; early?: boolean }>): Promise<StartAnswer | null> {
  const { ctx, reviewer, url, state } = on;
  const key = `${url}@${state.head}`;
  if (!startable || (await ctx.codeHost.readPullState(url)) !== "OPEN") return null;
  const first = await (early === true ? startEarlyFor : startFor)(ctx, reviewer, url, state);
  if (first !== null && !state.settled && ctx.reviewerStarted.has(key)) log(startedOnApprovalRedWords(url, state.head));
  return first;
}

/**
 * The reviewer a look of the head of `on` has started by now: `first` when the look started one, and otherwise a re-review the head is owed or that the next
 * look asks for.
 */
async function startedOf(on: ReviewedHead, first: StartAnswer | null): Promise<StartAnswer | null> {
  const { ctx, reviewer, url, state } = on;
  if (first !== null) return first;
  return await owedRereview(on) ?? await rereviewFor(ctx, reviewer, url, state);
}

/**
 * The dialog a reviewer is stuck on at the head of `on`, as the pool's read carries it (A11-221): a reviewer started for the head with no review posted on it
 * yet, or one re-reviewing a head its block stands on, is helped past a dialog once, when `reviewing` says a reviewer is live for the head and `posted` says
 * its verdict is owed. A reviewer started before its head's approval was carried has no review of its own posted, so it is still helped past a dialog.
 */
async function dialogOf(on: ReviewedHead, { reviewing, posted }: Readonly<{ reviewing: boolean; posted: boolean }>): Promise<string | null> {
  const { ctx, reviewer, url, state } = on;
  const head = state.head;
  const key = `${url}@${head}`;
  const mayShowDialog = ctx.reviewerStarted.has(key) && (!reviewPostedAt(state.reviews, head) || ctx.reviewerRereviewed.has(key));
  const stuck = reviewing && mayShowDialog ? await stoppedDialog(ctx, reviewer, url, { pr: url, head }) : null;
  return stuck === null ? null : await freshReviewerOnce(ctx, reviewer, { url, state, stuck, owed: !posted });
}

/**
 * The pool's read of the head of `on`, as the board shows it: the head's word, verdict and refusals, the carried approval, the unposted verdict line, and
 * what `found` carries from the look -- whether a reviewer is live, what was started, the took-over and unclaimed notes, and the dialog.
 */
function pullReadOf(on: ReviewedHead, found: Readonly<{ reviewing: boolean; carried: boolean; started: StartAnswer | null; unposted: string | null; tookOver: string | undefined; unclaimed: PullRead["unclaimed"]; dialog: string | null }>): PullRead {
  const { ctx, url, state } = on;
  const head = state.head;
  const { reviewing, carried, started, unposted, tookOver, unclaimed, dialog } = found;
  const key = `${url}@${head}`;
  const rereviewed = reviewing && ctx.reviewerRereviewed.has(key) && mayBeAnswered(reviewVerdict(state.reviews, head));
  return {
    head, settled: state.settled, reviewing, verdict: reviewWordAt(state.reviews, head) ?? (carried ? "approved" : null),
    ...whyUnreviewed(on, started?.refusal ?? restartRefusalsOf(ctx).get(url) ?? null), unposted, ...(tookOver === undefined ? {} : { tookOver }), ...(unclaimed === undefined ? {} : { unclaimed }),
    ...(dialog === null ? {} : { dialog }), ...(rereviewed ? { rereview: true } : {}), ...decisionOwed(ctx, { url, state, reviewing }),
  };
}

/** Why the head of `on` has no review yet, as a part of the pool's read: the start that was `refused`, or the block its reviewer reported (HEY-275), said in place of a review an earlier commit had, since nothing is about to review it. */
function whyUnreviewed(on: ReviewedHead, refused: string | null): Pick<PullRead, "earlier" | "refusal"> {
  const { ctx, url, state } = on;
  const blocked = ctx.reviewerReposts.get(`${url}@${state.head}`)?.blocked;
  if (blocked === undefined) return { earlier: earlierReviewWord(state.reviews, state.head), refusal: refused };
  return { earlier: null, refusal: refused ?? `${REVIEW_BLOCKED_PREFIX}${blocked.reason}` };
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

/**
 * A look taken while no run held the pull request knows no Decisions to tell a person's answer from (HEY-82): when the head of `state` has a decision asked over it, its look, in the pool `ctx`, takes them as the ticket of the run that now holds `url`
 * first reads.
 */
function keepFirstDecisions(ctx: PoolContext, url: string, state: ReviewState): void {
  const key = `${url}@${state.head}`;
  const look = ctx.reviewerMemory.looks.get(key);
  const held = heldBy(ctx, url);
  if (look === undefined || look.decisions !== undefined) return;
  if (held === undefined || decisionAskedOf(ctx, url, state) === null) return;
  ctx.reviewerMemory.looks.set(key, { ...look, decisions: decisionsOf(held.ticket.description) ?? "" });
  rememberReviewers(ctx);
}

/** Keeps on the look of the head `key`, in the pool `ctx`, the verdict `text` the door would not post, when it is a `needs a decision` (HEY-82), and when it was kept (HEY-146): the card reads it from there, and the next start's look drops both. */
function keepRefusedAsk(ctx: PoolContext, key: string, text: string): void {
  const look = ctx.reviewerMemory.looks.get(key);
  if (look === undefined || look.asked === text || verdictOfText(text).verdict !== "needs-decision") return;
  ctx.reviewerMemory.looks.set(key, { ...look, asked: text, askedAt: ctx.now() });
  rememberReviewers(ctx);
}

/** Whether the head `key` of `url`, in the pool `ctx`, waits on a person's answer to a verdict the door would not post (HEY-82): posting it again, or starting another reviewer, would only ask the same until the ticket's Decisions change or the session answers the ask (HEY-146). */
function awaitsAnswer(ctx: PoolContext, url: string, key: string): boolean {
  const look = ctx.reviewerMemory.looks.get(key);
  return look?.asked !== undefined && !isAnswered(keptAskAnswer(ctx, url, look));
}

/** Whether `answer` holds anything a person answered. PURE. */
const isAnswered = (answer: Pick<AnsweredBy, "decided" | "session">): boolean => answer.decided.length > 0 || answer.session.length > 0;

/** The time a session's answer must follow to answer the ask kept on `look`: when it was kept, or, for a look kept before that was recorded, when the look began; undefined for a look with no kept ask. PURE. */
const keptAskSince = (look: Look | undefined): number | undefined => (look?.asked === undefined ? undefined : look.askedAt ?? look.at);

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

/**
 * The cycle of the first review of the head of `on`: any review posted at the head is its verdict. A head whose newest reviewer was briefed with what had answered a review, and has none posted at it (a re-review after a rebase, HEY-250), keeps that
 * brief in its prompt and its fresh start, and an older verdict file, the refused one among them, is not posted for it.
 */
function firstReviewCycle(on: ReviewedHead): VerdictCycle {
  const { ctx, reviewer: port, url, state } = on;
  const [key, ref] = [`${url}@${state.head}`, { pr: url, head: state.head }];
  const { rereview, at = 0 } = ctx.reviewerMemory.looks.get(key) ?? {};
  return {
    port, url, state, handedOver: () => false,
    posted: (reviews) => reviewPostedAt(reviews, state.head),
    fileOf: () => (rereview === undefined ? port.verdictFileOf(ref) : fileWrittenSince(port, ref, at)),
    brief: () => promptAgain(on, rereview),
    startFresh: (how) => startAgain(ctx, port, url, state, { ...how, answers: answersToKeptAsk(ctx, url, key), rereview }),
  };
}

/** What a retry of the first review of the head `key` of `url`, in the pool `ctx`, tells its fresh reviewer: what answered the ask the door refused for that head, as an answer to a block, or undefined when nothing has (HEY-146). */
function answersToKeptAsk(ctx: PoolContext, url: string, key: string): Answers | undefined {
  const answer = keptAskAnswer(ctx, url, ctx.reviewerMemory.looks.get(key));
  return isAnswered(answer) ? { ...answer, changed: [], amended: [], replies: [], askedDecision: false } : undefined;
}

/**
 * The verdict of the head of `on`, which has a review posted (HEY-145): the line about a re-review whose own verdict is not posted, or null. A repost record that is not that re-review's (the first review's, an earlier re-review's, or one of a
 * re-review that is owed nothing now) is over, and is dropped.
 */
async function rereviewUnpostedLine(on: ReviewedHead): Promise<string | null> {
  const { ctx, url, state } = on;
  const key = `${url}@${state.head}`;
  const cycle = rereviewCycle(on);
  if (isAnotherCycles(ctx.reviewerReposts.get(key), cycle) && ctx.reviewerReposts.delete(key)) rememberReviewers(ctx);
  return cycle === null || awaitsAnswer(ctx, url, key) ? null : unpostedVerdict(ctx, cycle);
}

/** Whether the record `repost` belongs to a cycle other than `cycle`, or to one that is over (`cycle` null). PURE. */
const isAnotherCycles = (repost: Repost | undefined, cycle: VerdictCycle | null): boolean => cycle === null || repost?.since !== cycle.since;

/** The cycle of the re-review of the head of `on` that has posted no verdict (HEY-145), or null when the head is owed none. Its fresh start is a re-review again, briefed with what summoned the first one, and is none of the run's rounds. */
function rereviewCycle(on: ReviewedHead): VerdictCycle | null {
  const owed = unpostedRereviewOf(on);
  if (owed === null) return null;
  const { reviewer: port, url, state } = on;
  return {
    port, url, state, ...owed,
    brief: () => promptAgain(on, owed.answered),
    startFresh: (how) => startFreshRereview(on, owed, how),
  };
}

/**
 * What the re-reviewer of the head of `on` is prompted with: the ticket's brief, and what its start was told had `answered` the review.
 * @param on the reviewed head, in the pool
 * @param on.ctx the pool
 * @param on.url the pull request's address
 * @param on.state the pull request's review state at the head
 * @param answered what the start was told had answered the review, when something did
 */
async function promptAgain({ ctx, url, state }: ReviewedHead, answered: ReviewBrief["rereview"]): Promise<ReviewBrief> {
  return { ...await briefOf(ctx, url, state), ...(answered === undefined ? {} : { rereview: answered }) };
}

/** What a fresh re-review answers while the run's worker is working: it waits (A11-274), so the reviewer never reads a description the worker is still editing. */
const WORKER_AT_WORK: StartAnswer = { refusal: null, tookOver: null, skipped: "working" };

/** Starts the fresh re-review of the head of `on` that stands in for `owed`, unless it is to wait; `how` is what the cycle asks of the start. */
async function startFreshRereview(on: ReviewedHead, owed: UnpostedRereview, how: FreshStart): Promise<StartAnswer> {
  const { ctx, reviewer, url, state } = on;
  const held = heldBy(ctx, url);
  const started = held !== undefined && !mayRereviewDecision(held) ? WORKER_AT_WORK
    : await startOnLookingAgain(on, { posted: owed.posted, stillOwed: how.stillOwed }, () => rereviewInPlace({ ...on, fresh: { counts: how.counts } }, owed.answered));
  if (leavesPaneIdle(started)) await closeEndedReviewer(reviewer, { pr: url, head: state.head });
  return started;
}

/** The re-review of the head of `on` again: with what had `answered` the review when the look kept it, else as one asked for by hand. */
const rereviewInPlace = (on: ReviewedHead, answered: ReviewBrief["rereview"]): Promise<StartAnswer> => (answered === undefined ? rereviewOnAsk(on) : rereviewAgain(on, answered));

/**
 * Whether the answer of a fresh start leaves the ended reviewer's pane with nothing more asked of it: it would hold the host's room, and keep a re-review of a new answer from starting. PURE.
 * @param given the answer of the fresh start
 * @param given.refusal why the start was refused, null when it was not
 * @param given.skipped why no reviewer was started, when none was
 */
const leavesPaneIdle = ({ refusal, skipped }: StartAnswer): boolean => refusal !== null || skipped === "working" || skipped === "fit";

/** Closes through `port` the reviewer for `ref` that has ended; one still working is left as it is, and a refusal is said. */
async function closeEndedReviewer(port: ReviewerPort, ref: ReviewerRef): Promise<void> {
  const answer = await port.close(ref);
  if ("refusal" in answer) log(answer.refusal);
}

/** What a repost record carries to say whose it is (HEY-145), from the `since` of its cycle: nothing for a first review's. PURE. */
const ownerOf = ({ since }: VerdictCycle): Pick<Repost, "since"> => (since === undefined ? {} : { since });

/**
 * A reviewer that ended without a review at its head on its pull request (A11-83): the verdict file it wrote is posted again through the door, and a
 * reviewer that ended with no file is prompted once. Every attempt is remembered per head (`reviewerReposts`), and `MAX_REPOST_ATTEMPTS` is the most
 * there are: past them, and when the door refuses a repost for good, the pool `ctx` gives up on this `cycle` and schedules a fresh one ({@link VERDICT_RETRY_MS}, A11-485), and the run says both. Returns that line, or null while there is
 * nothing to say: the reviewer is still working, or an attempt is still to come. Nothing is attempted while the reviewer is working.
 */
async function unpostedVerdict(ctx: PoolContext, cycle: VerdictCycle): Promise<string | null> {
  const { url, state: { head } } = cycle;
  const line = isReviewBlocked(ctx, url, head) ? null : await owedVerdict(ctx, cycle);
  const blocked = ctx.reviewerReposts.get(`${url}@${head}`)?.blocked;
  return blocked === undefined ? line : blockedVerdict(cycle, blocked);
}

/** The line {@link unpostedVerdict} says of a head of the pool `ctx` whose reviewer had not said, before this look, that it can give no verdict: what `cycle` still owes it, or null. */
async function owedVerdict(ctx: PoolContext, cycle: VerdictCycle): Promise<string | null> {
  const { url, state } = cycle;
  const key = `${url}@${state.head}`;
  const repost = ctx.reviewerReposts.get(key);
  if (repost?.retryAt !== undefined) return retryVerdict(ctx, cycle, { reason: repost.reason ?? NOT_ON_PULL, retryAt: repost.retryAt });
  const reason = await verdictGivenUp(ctx, cycle);
  if (reason === null || awaitsAnswer(ctx, url, key) || cycle.handedOver()) return null;
  const personAnswered = ctx.reviewerMemory.looks.get(key)?.asked !== undefined;
  return scheduleRetry(ctx, url, key, { reason, wait: personAnswered ? 0 : VERDICT_RETRY_MS });
}

/** The line a run says of the head of `cycle`, whose reviewer is `blocked` (HEY-275). The reviewer has said all it will, so its pane is closed, on a later look if this one cannot; its checkout stays until a restart or the pull request's end. */
async function blockedVerdict(cycle: VerdictCycle, blocked: Blocked): Promise<string> {
  const ref = { pr: cycle.url, head: cycle.state.head };
  if (await cycle.port.live(ref)) await closeEndedReviewer(cycle.port, ref);
  return blockedLine(blocked);
}

/**
 * Keeps the word of the reviewer of the head of `on` that it can give no verdict (HEY-275) when no sweep has seen it yet, and answers whether the head is blocked. For the pass after a restart, which would take that reviewer for a lost one: one still at work may yet
 * give a verdict, and a verdict file written since the reviewer started wins, and is the pass's to post.
 */
export async function keepUnseenBlock(on: ReviewedHead): Promise<boolean> {
  const { ctx, reviewer, url, state } = on;
  if (isReviewBlocked(ctx, url, state.head)) return true;
  if (wroteVerdictSinceStart(on) || await reviewer.settled({ pr: url, head: state.head }) === "working") return false;
  const look = ctx.reviewerMemory.looks.get(`${url}@${state.head}`);
  return keepBlock(on, look !== undefined && reviewPostedAt(state.reviews, state.head) ? { since: look.at } : {});
}

/** Whether the newest reviewer of the head of `on` wrote a verdict file (HEY-275): one left in the reused checkout by the reviewer before it is not its word, so it does not hide why this one gave none. */
function wroteVerdictSinceStart(on: ReviewedHead): boolean {
  const look = on.ctx.reviewerMemory.looks.get(`${on.url}@${on.state.head}`);
  return fileWrittenSince(on.reviewer, { pr: on.url, head: on.state.head }, look === undefined ? 0 : startOfLook(look)) !== null;
}

/** Keeps, in the pool, what the reviewer of the head of `on` wrote of why it can give no verdict (HEY-275), and answers whether it wrote any. `owner` says which cycle's record it is. */
function keepBlock(on: ReviewedHead, owner: Pick<Repost, "since">): boolean {
  const { ctx, url, state: { head } } = on;
  const read = usableBlockOf(on);
  if (read === null) return false;
  const [key, blocked] = [`${url}@${head}`, blockedFrom(read)];
  ctx.reviewerReposts.set(key, { ...withoutKeys(ctx.reviewerReposts.get(key) ?? { attempts: 0 }, "retryAt"), ...owner, blocked });
  rememberReviewers(ctx);
  log(`${url}: the review of ${head.slice(0, 8)} is blocked (${blocked.fault}): ${couldNotRun(blocked)}; no other reviewer is started for it by itself`);
  return true;
}

/** What the newest reviewer of the head of `on` wrote of why it can give no verdict (HEY-275), or null. Words from before it started are an earlier one's; words the board cannot use are said once in the log, and count as none. */
function usableBlockOf(on: ReviewedHead): ReviewBlock | null {
  const { ctx, url, state: { head } } = on;
  const read = on.reviewer.blockedOf?.({ pr: url, head }) ?? null;
  if (read === null) return null;
  if ("unusable" in read) {
    sayOnce(ctx, `${url}@${head}#blocked-unusable`, `${url}: the reviewer for ${head.slice(0, 8)} left word that it could give no verdict, which cannot be used: ${redactForLog(read.unusable)}`);
    return null;
  }
  const look = ctx.reviewerMemory.looks.get(`${url}@${head}`);
  return look !== undefined && read.at < startOfLook(look) ? null : read;
}

/** Forgets, in the pool `ctx`, the blocked reviews of `url` at every head but the one `kept` names (HEY-275): a new commit is reviewed afresh. */
function forgetEarlierBlocks(ctx: PoolContext, url: string, kept: string): void {
  const earlier = [...ctx.reviewerReposts].filter(([key, { blocked }]) => blocked !== undefined && key !== kept && key.startsWith(`${url}@`));
  for (const [key] of earlier) ctx.reviewerReposts.delete(key);
  if (earlier.length > 0) rememberReviewers(ctx);
}

/**
 * Records when the pool next starts a fresh reviewer for a head it gave up on, with the reason it gave up, and answers the line the run says (A11-485). On disk, so a restart keeps it. A head whose question a person has now answered (HEY-82) is owed it at once, with no `wait`.
 * @param ctx the pool
 * @param url the pull request's address
 * @param key the `url@head` of the head given up on
 * @param given why the pool gave up, and how long before the retry
 * @param given.reason why the pool gave up on the verdict
 * @param given.wait milliseconds until the fresh reviewer, by default the verdict retry time
 */
function scheduleRetry(ctx: PoolContext, url: string, key: string, { reason, wait = VERDICT_RETRY_MS }: Readonly<{ reason: string; wait?: number }>): string {
  const retryAt = ctx.now() + wait;
  ctx.reviewerReposts.set(key, { ...ctx.reviewerReposts.get(key) ?? { attempts: MAX_REPOST_ATTEMPTS }, reason, retryAt });
  rememberReviewers(ctx);
  log(`${url}: the verdict at ${splitHeadKey(key).head.slice(0, 8)} is not posted (${reason}), so a fresh reviewer is started for it at ${new Date(retryAt).toISOString()}`);
  return unpostedLine(reason, retryAt);
}

/**
 * A head the pool `ctx` gave up on in `cycle` (A11-485): before its retry time the line says when it is; from then, while the pull request is open, the cycle starts again with a fresh reviewer, its attempts counted from none, so it has its own prompt and its own
 * reposts. Recorded BEFORE the start, as every start is. A refused start is scheduled again, and is not counted as herdr's refusal of the head (`counts: false`): two refused retries must not hand the head to a person.
 * A pull request GitHub shows merged or closed owes no verdict, and nothing is said; its memory is forgotten when it is retired. While the reviewer still works, or the pull request cannot be read, the line and its retry time stay,
 * so a retry that stays overdue is still seen by the `unrouted-human-wait` signal. A retry the pool finds it owes nothing after all, looking again right before the start (A11-519), starts nothing: a review posted meanwhile ends
 * the head's record, and anything else keeps the retry as it stood, looked at again on the next sweep. The verdict file the head has does not stop it: that file was given up on, and the fresh reviewer writes its own.
 * @param ctx the pool
 * @param cycle the cycle of attempts at the head's verdict
 * @param given the reason the pool gave up, and when the fresh reviewer is due
 * @param given.reason why the pool gave up on the verdict
 * @param given.retryAt when the fresh reviewer is due, in milliseconds
 */
async function retryVerdict(ctx: PoolContext, cycle: VerdictCycle, { reason, retryAt }: Readonly<{ reason: string; retryAt: number }>): Promise<string | null> {
  const { port, url, state } = cycle;
  const key = `${url}@${state.head}`;
  if (ctx.now() < retryAt) return unpostedLine(reason, retryAt);
  if (await port.settled({ pr: url, head: state.head }) === "working") return unpostedLine(reason, retryAt);
  const pull = await ctx.codeHost.readPullState(url);
  if (pull === null) return unpostedLine(reason, retryAt);
  if (pull !== "OPEN") return null;
  const before = ctx.reviewerReposts.get(key);
  ctx.reviewerReposts.set(key, { attempts: 0, ...ownerOf(cycle) });
  const started = await cycle.startFresh({ counts: false });
  if (started.skipped === "posted") return null;
  if (started.skipped !== undefined) {
    if (before !== undefined) ctx.reviewerReposts.set(key, before);
    return unpostedLine(reason, retryAt);
  }
  if (started.refusal !== null) return scheduleRetry(ctx, url, key, { reason: `a fresh reviewer could not be started: ${started.refusal}` });
  log(`${url}: the verdict at ${state.head.slice(0, 8)} was still not posted, so a fresh reviewer was started for it`);
  return null;
}

/**
 * Starts a new reviewer for a head whose reviewer has ended; `counts` says whether herdr's refusal of it counts toward the head's refusal note (A11-241). It does not adopt a pane herdr still lists for the head: that is the reviewer that ended, and the port closes it before it starts the new one. The memory is written by the start.
 * It is the one path of every fresh start (A11-459, A11-485 and A11-496), and it LOOKS AGAIN FIRST (A11-519): a start closes the reviewer before it, so one that was still working, or whose review landed after the sweep read the pull request, would be cut
 * off and paid for twice. It answers `skipped` with the reason, and starts nothing, when {@link noRestartFor} finds one, or when `stillOwed`, a caller's own last look, says the head is owed none (`file`). The brief is made before that look, since it reads the tracker (HEY-207) and a review can land during a slow read.
 * `ctx` is the pool, `port` the reviewer, and `url` and `state` the pull request at the head. `stuck` replaces a reviewer stopped on a dialog it cannot answer (A11-496), which the port reads as working, since it has not exited.
 * `rereview` is what the reviewer before it was told had answered a review (HEY-250), which this one is told again. `answers` is what a person answered to the ask the door refused for this head (HEY-146): the fresh reviewer is then briefed as a block's re-review, with it, though its start stays a first review's. They are read before the start, which records a look that drops the ask.
 */
async function startAgain(ctx: PoolContext, port: ReviewerPort, url: string, state: ReviewState, { counts, stillOwed, stuck, answers, rereview }: Readonly<{ counts: boolean; stillOwed?: () => boolean; stuck?: true; answers?: Answers; rereview?: ReviewBrief["rereview"] }>): Promise<StartAnswer> {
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

const restartRefusalsOf = (ctx: PoolContext): Map<string, string> => {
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
async function startOnLookingAgain({ ctx, reviewer, url, state }: ReviewedHead, { posted, stillOwed, stuck }: FreshLook, start: () => Promise<StartAnswer>): Promise<StartAnswer> {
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
async function startWith(ctx: PoolContext, reviewer: ReviewerPort, url: string, head: string, kind: StartKind): Promise<StartAnswer> {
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
  keepStart(ctx, { key, seat: started.label, restart: kind.restarts === true });
  ctx.fit.reviewerKeys.set(runUnitName(started.label), reviewerKeys(ctx, url));
  rememberReviewers(ctx);
  log(`${url}: started ${started.label} ${kind.says} ${head.slice(0, 8)}`);
  if (kind.recorded === ctx.reviewerStarted) sayGreenGap(ctx, url, head, key);
  if (started.tookOver !== undefined) log(`${url}: ${started.tookOver}`);
  return { refusal: null, tookOver: started.tookOver ?? null, label: started.label, ...withUnclaimed(started.unclaimed) };
}

/** Counts the start of `key` in `ctx`, a restart when `restart` says so, and keeps with its look the `seat` its reviewer was started in, so its review is still counted once the seat is given up (HEY-341). */
function keepStart(ctx: PoolContext, { key, seat, restart }: Readonly<{ key: string; seat: string; restart: boolean }>): void {
  recordStart(ctx.reviewerMemory.starts, { key, at: ctx.now(), restart });
  const { looks } = ctx.reviewerMemory;
  const look = looks.get(key);
  if (look !== undefined) looks.set(key, { ...look, seat });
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
function reviewerWait(ctx: PoolContext, url: string, head: string): Wait | null {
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
 * One `cycle` of attempts at a head's verdict (A11-83, A11-459): the reason the pool `ctx` gives up on it, or null while an attempt is still to come or the reviewer is working. Its review may have been posted since the sweep read the pull request, the code host sharing one read among a sweep's readers, so the pull request is read afresh first.
 */
async function verdictGivenUp(ctx: PoolContext, cycle: VerdictCycle): Promise<string | null> {
  const { port, url, state } = cycle;
  const { head } = state;
  const { reviewerReposts } = ctx;
  const ref = { pr: url, head };
  const key = `${url}@${head}`;
  const repost = reviewerReposts.get(key) ?? { attempts: 0 };
  const recordRepost = (next: Repost) => {
    reviewerReposts.set(key, { ...next, ...ownerOf(cycle) });
    rememberReviewers(ctx);
  };
  if (repost.attempts >= MAX_REPOST_ATTEMPTS) return repost.reason ?? NOT_ON_PULL;
  if (await port.settled(ref) === "working" || cycle.handedOver()) return null;
  const fresh = await ctx.codeHost.readReviewState(url, { fresh: true });
  if (fresh !== null && fresh.head === head && cycle.posted(fresh.reviews)) return null;
  const file = cycle.fileOf();
  const on = { ctx, reviewer: port, url, state };
  if (!wroteVerdictSinceStart(on) && keepBlock(on, ownerOf(cycle))) return null;
  if (file === null) return noFileGivenUp(ctx, { cycle, ref, repost, record: recordRepost });
  return repostedGivenUp(ctx, { cycle, ref, file, repost, record: recordRepost });
}

/**
 * What the pool `ctx` does when a head's verdict `cycle` has no file to post: a second look with no file ends the cycle, a first look prompts the reviewer
 * once, and a fresh reviewer ended with no file starts one more (A11-459). `ref` is the head the reviewer was for, `repost` the record of attempts so far,
 * and `record` writes the record's next. A second look with no file means the prompt failed or wrote none, as when a board restart took the pane.
 */
async function noFileGivenUp(ctx: PoolContext, { cycle, ref, repost, record }: Readonly<{ cycle: VerdictCycle; ref: ReviewerRef; repost: Repost; record: (next: Repost) => void }>): Promise<string | null> {
  const { url } = cycle;
  if (repost.fresh === true) return NO_VERDICT_FILE;
  if (repost.attempts > 0) { if (repost.reason !== NO_VERDICT_FILE) return NO_VERDICT_FILE; await startFreshReviewer(ctx, cycle, record); return null; }
  record({ attempts: 1, reason: NO_VERDICT_FILE });
  const prompted = await cycle.port.reprompt(ref, await cycle.brief());
  if ("refusal" in prompted) log(`${url}: ${prompted.refusal}`);
  return null;
}

/**
 * What the pool `ctx` does when a head's verdict `cycle` has a file `file` to repost through the verdict door: the count is kept until a review at the head
 * is on the pull request, and a final refusal keeps the refused verdict for the planner (A11-290). `ref` is the head the reviewer was for, `repost` the
 * record of attempts so far, and `record` writes the record's next.
 */
async function repostedGivenUp(ctx: PoolContext, { cycle, ref, file, repost, record }: Readonly<{ cycle: VerdictCycle; ref: ReviewerRef; file: string; repost: Repost; record: (next: Repost) => void }>): Promise<string | null> {
  const { url, state } = cycle;
  const head = state.head;
  const key = `${url}@${head}`;
  const answer = await cycle.port.repostVerdict(ref, file);
  if ("posted" in answer) { record({ attempts: repost.attempts + 1 }); log(`${url}: posted the verdict file ${file} for ${head.slice(0, 8)} through the verdict door`); return null; }
  const attempts = answer.final ? MAX_REPOST_ATTEMPTS : repost.attempts + 1;
  record({ attempts, reason: answer.refusal });
  if (attempts >= MAX_REPOST_ATTEMPTS) { const written = attempt(() => readFileSync(file, "utf8")); if (written.ok) keepRefusedAsk(ctx, key, written.value); }
  log(`${url}: the verdict at ${head.slice(0, 8)} is not posted (${answer.final ? "not retried" : `attempt ${attempts} of ${MAX_REPOST_ATTEMPTS}`}): ${answer.refusal}`);
  return attempts >= MAX_REPOST_ATTEMPTS ? answer.refusal : null;
}

/**
 * Starts the one fresh reviewer a head gets after its reviewer ended with no verdict file and its prompt came to nothing (A11-459). Recorded BEFORE the start, as every start is, so a stop in the middle never starts a second one;
 * a refusal of the start puts the mark back, so the next sweep tries again, and the cycle ends only once a fresh reviewer has itself ended with no file. Nothing is said while the new reviewer works. A start the pool finds it owes
 * nothing after all (A11-519) puts the mark back too, except for a review posted meanwhile, which has ended the head's record. A verdict file written since the prompt is what the prompt was for: the next sweep posts it, and no
 * fresh reviewer is started. `ctx` is the pool, `cycle` what the reviewer is for, and `record` writes the head's repost record.
 */
async function startFreshReviewer(ctx: PoolContext, cycle: VerdictCycle, record: (next: Repost) => void): Promise<void> {
  const { url, state } = cycle;
  const before = ctx.reviewerReposts.get(`${url}@${state.head}`) ?? { attempts: 1 };
  record({ ...before, fresh: true });
  const started = await cycle.startFresh({ counts: true, stillOwed: () => cycle.fileOf() === null });
  if (started.skipped === "posted") return;
  if (started.skipped !== undefined) record(before);
  else if (started.refusal === null) log(`${url}: the reviewer for ${state.head.slice(0, 8)} ended with no verdict file and its prompt did not bring one, so a fresh reviewer was started`);
  else record(before);
}

/**
 * Puts what herdr's refusals say of the run that holds `url` on its card, or takes it off once none is refused twice. A pull request no run holds has no card: `atomaut doctor` is where it is read. Writes the queue only when the card changes. It runs on every look, so a run that was not finished when its refusal came or went is brought into line once it is.
 * @param ctx the pool
 * @param url the pull request's address
 */
export function showStartRefusals(ctx: PoolContext, url: string): void {
  const held = heldBy(ctx, url);
  if (held === undefined) return;
  const next = recordReviewerRefusal(ctx.store.get(), held.ticket.key, refusalNoteOf(ctx, held), ctx.now());
  if (next !== ctx.store.get()) ctx.store.set(next);
}

/**
 * What herdr's refusals say of a run (A11-241): each of its pull requests whose reviewer herdr has refused to start {@link REFUSED_TWICE} times for the same reason, as `<pull request>: <herdr's reason>`, joined; null while none is.
 * A refusal that is not herdr's (a claim another instance holds, checks not green) is never counted, so it never reaches here.
 * @param ctx the pool
 * @param entry the run whose pull requests' refusals are said
 */
function refusalNoteOf(ctx: PoolContext, entry: Entry): string | null {
  const lines = pullsOf(entry).flatMap(({ url }) => [...ctx.reviewerMemory.refusals]
    .filter(([key, { count }]) => key.startsWith(`${url}@`) && count >= REFUSED_TWICE).map(([, { reason }]) => `${pullLabel(url)}: ${reason}`));
  return lines.length > 0 ? lines.join("; ") : null;
}

/**
 * Forgets the refusals of every head of `url` but the one under `kept` (`url@head`): a new head is a new review, and a head whose review is posted keeps none (`kept` null). Returns whether any went.
 * @param ctx the pool
 * @param url the pull request's address
 * @param kept the `url@head` whose refusals stay, or null for none
 */
function forgetRefusalsExcept(ctx: PoolContext, url: string, kept: string | null): boolean {
  const { refusals } = ctx.reviewerMemory;
  const stale = [...refusals.keys()].filter((key) => key.startsWith(`${url}@`) && key !== kept);
  for (const key of stale) refusals.delete(key);
  return stale.length > 0;
}

/**
 * Notes the first look that reads a head's checks settled green with no review on it, which the gap to its reviewer's start is counted from (A11-306).
 * @param ctx the pool
 * @param key the `url@head` of the head
 */
function noteGreen(ctx: PoolContext, key: string): void {
  if (!ctx.greenSeen.has(key)) ctx.greenSeen.set(key, ctx.now());
}

/**
 * Forgets the green read of every head of `url` but the one under `kept` (`url@head`; none when null): a new head is read afresh, and a head whose checks went red again, or whose review is posted, is counted from its next green (A11-306).
 * @param ctx the pool
 * @param url the pull request's address
 * @param kept the `url@head` whose green read stays, or null for none
 */
function forgetGreen(ctx: PoolContext, url: string, kept: string | null): void {
  for (const key of [...ctx.greenSeen.keys()]) if (key.startsWith(`${url}@`) && key !== kept) ctx.greenSeen.delete(key);
}

/**
 * The first review of a head, whose refusals of herdr's count toward asking a person (A11-241). `how` says whether it replaces a retired reviewer, for the reviewer figures (A11-519).
 * @param ctx the pool
 * @param reviewer the reviewer port it starts the reviewer with
 * @param url the pull request's address
 * @param state the pull request's review state at the head
 * @param how whether the start replaces a retired reviewer (`restarts`)
 */
export async function startFor(ctx: PoolContext, reviewer: ReviewerPort, url: string, state: ReviewState, how: Readonly<{ restarts?: true }> = {}): Promise<StartAnswer> {
  if (await waitsForRoom({ ctx, reviewer, url, state })) return NO_ROOM;
  return startWith(ctx, reviewer, url, state.head, { ...await firstReviewKind(ctx, url, state), ...how, counts: true });
}

/** What a start the host has no room for answers. */
const NO_ROOM: StartAnswer = { refusal: null, tookOver: null, skipped: "fit" };

/** Whether a `reviewer` for `head` of `state`, the pull request at `url` in the pool `ctx`, would wait to fit the host: asked before its brief is made, which reads the tracker (HEY-207), since a head that waits is not about to be briefed. One herdr already lists takes nothing more. */
async function waitsForRoom({ ctx, reviewer, url, state: { head } }: ReviewedHead): Promise<boolean> {
  return !await reviewer.live({ pr: url, head }) && reviewerWait(ctx, url, head) !== null;
}

/**
 * The first review of a head, started by the early pass of green heads (A11-306): the same start, whose refusals count nothing, since the full sweep counts them.
 * @param ctx the pool
 * @param reviewer the reviewer port it starts the reviewer with
 * @param url the pull request's address
 * @param state the pull request's review state at the head
 */
async function startEarlyFor(ctx: PoolContext, reviewer: ReviewerPort, url: string, state: ReviewState): Promise<StartAnswer> {
  if (await waitsForRoom({ ctx, reviewer, url, state })) return NO_ROOM;
  return startWith(ctx, reviewer, url, state.head, { ...await firstReviewKind(ctx, url, state), counts: false });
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
 * The replies to the reviewer's block, posted after it by the board's own account or a person the org declares (`replyAuthorsOf`), or null when they could not be asked: the account the board acts
 * as cannot be read, or the code host does not answer. Null is never "no reply", so the head is asked about again on the next look; it is said once. A code host of contract 1.1 has no replies to read, so none are quoted and no re-review is asked.
 * @param ctx the pool
 * @param url the pull request's address
 * @param key the `url@head` the replies are for
 * @param since the time the replies must be newer than
 */
async function repliesAfter(ctx: PoolContext, url: string, key: string, since: number): Promise<readonly Reply[] | null> {
  const { codeHost, ownLogin, refusedHeads } = ctx;
  const unasked = `${key}#replies`;
  const said = (why: string) => {
    if (refusedHeads.has(unasked)) return;
    refusedHeads.add(unasked);
    log(`${url}: ${why}, so a reply to its review is not looked for; the next look asks again`);
  };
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
function leaveIfTaken(ctx: PoolContext, url: string, key: string): void {
  if (LOOKING.get(ctx)?.has(key) === true) claimWaitsHeardBy(ctx, url)?.();
}

/** Starts the re-review that what answered the review `answered` of the head of `on` asks for, when something did and its run has a round for it; `look` is the head's last and `block` the standing one. */
async function answerReview(on: ReviewedHead, { look, block, answered }: Readonly<{ look: Look | undefined; block: Review | null; answered: Review }>): Promise<StartAnswer | null> {
  const { ctx, url, state } = on;
  const { head } = state;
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
 * The pull request's replies to the review after `since`, as a re-review quotes them, or null when they could not be read. The board's own record of a refused re-review is a comment of its account, and answers nothing (A11-290).
 *
 * @param on the pull request's address and head, in the pool `ctx`
 * @param since the time the replies must be newer than
 */
async function repliesToQuote(on: ReviewedHead, since: number): Promise<readonly ReviewerReply[] | null> {
  const { ctx, url, state } = on;
  const replies = await repliesAfter(ctx, url, `${url}@${state.head}`, since);
  return replies?.filter(({ text }) => !isRereviewComment(text)).map(({ author, url: where, text }) => ({ author, url: where, text })) ?? null;
}

/**
 * What the person's session answered to an ask of a run after `since` (HEY-100), as replies a re-review quotes: any ticket of its batch may name the ask. An answers file that cannot be read counts as no answer, and is said once.
 *
 * @param ctx the pool
 * @param held the run that holds the pull request
 * @param since the time the answers must be newer than
 */
function sessionAnswersSince(ctx: PoolContext, held: Entry, since: number): ReviewerReply[] {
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
async function startRereview(on: ReviewedHead, answers: Answers): Promise<StartAnswer> {
  const { ctx, url, state } = on;
  const brief = await briefOf(ctx, url, state);
  const held = heldBy(ctx, url);
  return startBriefedRereview(on, rereviewBrief(brief, held, { ...answers, decided: decisionsChangeSince(decisionsLookOf(ctx, url, state), held) }));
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

/** Start a re-review of the head of `on`, its `ctx`, `reviewer`, `url` and `state`, with `brief`. */
async function startBriefedRereview(on: ReviewedHead, brief: ReviewBrief): Promise<StartAnswer> {
  const { ctx, reviewer, url, state, fresh, standsIn } = on;
  const marks = { ...(fresh === undefined ? {} : { restarts: true as const }), ...(standsIn === undefined ? {} : { standsIn }) };
  const started = await startWith(ctx, reviewer, url, state.head, { recorded: ctx.reviewerRereviewed, droppedKey: rereviewKey, says: "to re-review", brief, adopts: false, body: bodyOf(state), counts: fresh?.counts ?? true, ...marks });
  keepOwed(on, brief, started);
  if (standsIn !== undefined && fresh === undefined && started.label !== undefined) forgetAttempts(ctx, `${url}@${state.head}`);
  return started;
}

/** Forgets, in the pool `ctx`, the attempts made at the verdict of the head `key`: a reviewer started by hand or by the board in place of another counts its own (HEY-145). */
function forgetAttempts(ctx: PoolContext, key: string): void {
  if (ctx.reviewerReposts.delete(key)) rememberReviewers(ctx);
}

/** Keep in `ctx` the `brief` of a re-review that `replaces` a retired reviewer of `url`, and is no cycle's `fresh` one, while the host has no room for it (`skipped`, HEY-143) or its claim cannot be made (a `refusal` with `unclaimed`, HEY-337), and forget it once the start for the head of `state` is started or refused for anything else. */
function keepOwed({ ctx, url, state, replaces, fresh }: ReviewedHead, brief: ReviewBrief, { skipped, refusal, unclaimed }: StartAnswer): void {
  const key = `${url}@${state.head}`;
  const unmade = refusal !== null && unclaimed !== undefined;
  if (skipped !== "fit" && !unmade) ctx.fit.owed.delete(key);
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
  if (mayBeAnswered(reviewVerdict(state.reviews, state.head))) return startBriefedRereview({ ...on, replaces: true, ...again }, brief);
  ctx.fit.owed.delete(key);
  return null;
}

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
 * Routes the run that holds a block it has no round left to answer to the cap round's deciding agent (A11-495), or hands it to a person (once) when the board does not watch it, instead of starting the reviewer (A11-235).
 * @param ctx the pool
 * @param held the run that holds the pull request
 * @param answered the line that says what answered the review
 */
function unreviewedAtCap(ctx: PoolContext, held: Entry, answered: string): void {
  if (held.handedBack !== undefined) return;
  log(`${held.ticket.key}: ${answered}; it has no round left`);
  update(ctx, (queue) => rereviewAtCap(queue, held.ticket.key, answered, ctx.now()));
}

/**
 * Whether the head's block may be looked at again now: the checks have settled (or are red only for approval coverage, which the block's own review leaves red until the refusal is rerun, A11-549), no reviewer is live for the head, and it was not re-reviewed before looks were kept (such a head has no look to compare with, and
 * A11-156's one re-review by reply is spent). Nor may one whose re-reviewer said it can give no verdict (HEY-275), whatever answers the block: the next reviewer would meet the same obstacle, and would spend a round on it.
 * @param ctx the pool
 * @param reviewer the reviewer port
 * @param url the pull request's address
 * @param state the pull request's review state
 * @param look the head's last look, if any
 */
async function rereviewable(ctx: PoolContext, reviewer: ReviewerPort, url: string, state: ReviewState, look: Look | undefined): Promise<boolean> {
  const spent = look === undefined && ctx.reviewerRereviewed.has(`${url}@${state.head}`);
  return !spent && !isReviewBlocked(ctx, url, state.head) && (state.settled || await onlyApprovalRed(ctx, state)) && !await reviewer.live({ pr: url, head: state.head });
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

/**
 * The lines of the ticket's decisions that changed since `look` (A11-250): for a pull request a run holds, the decisions its ticket states now, against the decisions the head's last start was briefed with. Empty when no run holds the pull request
 * (no ticket is known), or the look is older than decisions were kept and so does not know them: such a head is re-reviewed by a reply or the body only. The deciding agent's decision to uphold the review is no change the reviewer is asked about: the worker answers the review (A11-553).
 * @param look the head's last look, if any
 * @param held the run that holds the pull request, if one does
 */
function decisionsChangeSince(look: Look | undefined, held: Entry | undefined): ReviewBodyLine[] {
  if (look?.decisions === undefined || held === undefined) return [];
  return changedLines(look.decisions, decisionsOf(held.ticket.description) ?? "").filter(({ text }) => !asksNothingOfReviewer(text));
}

/** The commit the body of `review` says it is of (`Review of #N at <sha>`), or null. PURE. */
export const namedCommitOf = (review: Review | null): string | null => /Review of #\d+ at [`]?([0-9a-f]{7,40})\b/i.exec(review?.body ?? "")?.[1] ?? null;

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
 * The lines of the pull request body that changed since `look`, as the reviewer is told them (A11-235): the old lines that are gone and the new ones, in reading order, with the lines that are blank left out, so a
 * change of spacing is no answer. Empty when the head has no look (the body it was started with is not known), or the body reads as it did.
 * @param look the head's last look, if any
 * @param state the pull request's review state
 */
function bodyChangeSince(look: Look | undefined, state: ReviewState): ReviewBodyLine[] {
  return look === undefined ? [] : changedLines(look.body, bodyOf(state));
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
 * Once its verdict is posted, the reviewer for this head closes: its workspace goes, and its checkout stays (`close`). One still working is kept
 * in `closing`, which `releaseReviewers` asks again: a not-convinced verdict starts a round, and no watch reads this run until it ends.
 * A re-review's reviewer is the exception (A11-156): the block that stands at its head is the one it answers, so it closes once it has posted its own review, or has ended its turn. One that ended its turn owing its verdict
 * is kept until a retry is scheduled for it (HEY-145), so the look that prompts it does not close it.
 * @param ctx the pool
 * @param reviewer the reviewer port
 * @param url the pull request's address
 * @param state the pull request's review state
 */
async function closeAnsweredReviewer(ctx: PoolContext, reviewer: ReviewerPort, url: string, state: ReviewState): Promise<void> {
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

/**
 * {@link recordReview}, not waited for: the reviewer's sessions are read from disk, and the look that saw the verdict goes on to close the reviewer meanwhile. One review is read once at a time.
 * @param ctx the pool
 * @param seen the review the board sees, at its head
 */
function recordReviewBeside(ctx: PoolContext, seen: SeenReview): void {
  const busy = recordingReviews.get(ctx) ?? new Set<string>();
  recordingReviews.set(ctx, busy);
  const key = `${seen.pr}@${seen.head}@${seen.posted}`;
  if (busy.has(key)) return;
  busy.add(key);
  const record: Promise<void> = recordReview(ctx, seen)
    .catch((err: unknown) => log(`${seen.pr}: the reviewer's tokens for its review at ${seen.head.slice(0, 8)} could not be recorded (${messageOf(err)})`))
    .finally(() => { busy.delete(key); reviewRecords.delete(record); });
  reviewRecords.add(record);
}

/**
 * Adds the review the board sees to the outcome record of the run that holds its pull request, with the reviewer's Codex tokens since that pull request's review before it, and appends the
 * record (A11-430). A run with no record yet, or one that holds this review already, is left alone before any session is read, so each look of a reviewed head costs nothing more. The run is read again once the sessions are, since the loop may have ended a round meanwhile.
 * @param ctx the pool
 * @param seen the review the board sees, at its head
 */
export async function recordReview(ctx: PoolContext, seen: SeenReview): Promise<void> {
  const held = heldBy(ctx, seen.pr);
  if (held?.outcomeRun === undefined || holdsReview(held.outcomeRun, seen)) return;
  const label = seatOfReview(ctx, seen);
  const read = label === undefined
    ? { unreadable: `the board holds no reviewer seat for ${seen.pr} at ${seen.head.slice(0, 8)}` }
    : await reviewerTurns({ dir: ctx.codexSessions, label, after: reviewTurnsAfter(held.outcomeRun, seen.pr), now: ctx.now() });
  const entry = ctx.store.get().entries.find(({ ticket }) => ticket.key === held.ticket.key);
  const ended = entry === undefined ? null : reviewEndOf(entry, seen, read, ctx.now());
  if (entry === undefined || ended === null) return;
  update(ctx, (queue) => recordOutcomeRun(queue, entry.ticket.key, ended.outcomeRun));
  if ("unreadable" in read) log(`${entry.ticket.key}: the reviewer's tokens for its review of ${seen.pr} could not be read: ${read.unreadable}`);
  appendOutcomeSaying(ctx.settings.stateDir, ended.record);
}

/** The seat of the reviewer of the head `head` of `pr`: the one its start kept in `looks`, or the one `heads` says holds the head, for a reviewer the pool did not start. */
function seatOfReview({ reviewerMemory: { heads, looks } }: PoolContext, { pr, head }: SeenReview): string | undefined {
  return looks.get(`${pr}@${head}`)?.seat ?? [...heads].find(([, held]) => held === head)?.[0];
}

/**
 * Says a claim that could not be written once per distinct reason, not once per pull request (A11-172): the pull request's own refusal line is its own, and this is the one line for the cause.
 * @param ctx the pool
 * @param unclaimed the claim problem the pull request reads
 * @param unclaimed.reason why the claim could not be written
 * @param unclaimed.started whether the reviewer started without a claim all the same
 */
function sayClaimProblem(ctx: PoolContext, { reason, started }: NonNullable<PullRead["unclaimed"]>): void {
  const said = `${CLAIM_PROBLEM}${reason}`;
  if (ctx.refusedHeads.has(said)) return;
  ctx.refusedHeads.add(said);
  log(started ? `reviews start without a claim on GitHub, because no other instance is seen: ${reason}` : `reviews cannot be claimed on GitHub: ${reason}`);
}

/**
 * The dialog the head's reviewer is stopped on and the port could not answer (A11-221, contract 1.6): its first line, and whether a fresh reviewer may be tried for it (A11-496: not for Codex's trust dialog, nor for the
 * last look's finding kept by a look that could not be made), or null while the reviewer shows none (a reviewer of 1.5, which has no `unblock`, never does). A dialog the port answered is logged. One it left is logged
 * once per dialog, with its text (contract 2.1), and kept on the pull request's read until a look finds none. A look that could not be made says nothing of a dialog, so the last look's finding at this head stands.
 * @param ctx the pool
 * @param reviewer the reviewer port
 * @param url the pull request's address
 * @param ref the reviewer's pull request and head
 */
async function stoppedDialog(ctx: PoolContext, reviewer: ReviewerPort, url: string, ref: ReviewerRef): Promise<StuckDialog | null> {
  const before = ctx.pullReads.get(url);
  const unread = (why: string): StuckDialog | null => {
    sayOnce(ctx, `${url}@${ref.head}#dialog-unread`, `${url}: the reviewer's dialog could not be looked at (${why}); the last look stands until one can`);
    return before?.head === ref.head && before.dialog !== undefined ? { first: before.dialog, restart: false } : null;
  };
  let seen: ReviewerDialog | null | undefined;
  try {
    seen = await reviewer.unblock?.(ref);
  } catch (err) {
    return unread(messageOf(err));
  }
  if (seen === null || seen === undefined) return null;
  if ("unread" in seen) return unread(seen.unread);
  if ("answered" in seen) {
    log(`${url}: answered the reviewer's dialog at ${ref.head.slice(0, 8)}: "${seen.answered}"`);
    return null;
  }
  sayOnce(ctx, `${url}@${ref.head}#dialog:${seen.stuck}`, `${url}: the reviewer stopped on a dialog it cannot answer: "${seen.stuck}"; its text: ${redactForLog(seen.text ?? seen.stuck)}`);
  return { first: seen.stuck, restart: seen.trust !== true };
}

/**
 * The first line of the dialog `stuck` that the reviewer of `url` at the head of `state` is stopped on, once the pool `ctx` has tried one fresh reviewer for the head in its place through `port` (A11-496), or null when it
 * did, so no person is asked. Only a head still `owed` its review gets one: a re-review's head has its review posted, and a carried approval needs none. A dialog the fresh reviewer may not be tried for, a head that had
 * its fresh reviewer already, and a start that was skipped keep the dialog for a person. A refused start does not: the port closes the stuck reviewer before it starts one, so the next look finds what is left. Nothing is
 * pressed in the dialog.
 * A replacement the host has no room for is still owed (HEY-143), so the one try is not spent on it.
 */
async function freshReviewerOnce(ctx: PoolContext, port: ReviewerPort, { url, state, stuck, owed }: Readonly<{ url: string; state: ReviewState; stuck: StuckDialog; owed: boolean }>): Promise<string | null> {
  const key = `${url}@${state.head}`;
  if (!stuck.restart || !owed || ctx.reviewerDialogRestarts.has(key)) return stuck.first;
  ctx.reviewerDialogRestarts.add(key);
  const started = await startAgain(ctx, port, url, state, { counts: false, stuck: true });
  if (started.skipped === "fit") ctx.reviewerDialogRestarts.delete(key);
  if (started.skipped !== undefined) return stuck.first;
  const head = state.head.slice(0, 8);
  log(started.refusal === null ? `${url}: a fresh reviewer was started at ${head}, once, because its reviewer stopped on a dialog the board cannot classify`
    : `${url}: a fresh reviewer for the dialog at ${head} could not be started (${started.refusal}); the next look reads what is left`);
  return null;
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
 * The state a look is made on: the one its caller read, else a read of the pull request. A reviewer that ended with no review on the pull request is about to have its verdict file posted again, so a state that shows no review is read afresh first (A11-356):
 * the code host may answer from a read made a few seconds ago, before the reviewer posted, and a verdict must not be posted twice.
 * @param ctx the pool
 * @param reviewer the reviewer port
 * @param url the pull request's address
 * @param given the state the caller read, if any
 */
async function readForLook(ctx: PoolContext, reviewer: ReviewerPort, url: string, given: ReviewState | undefined): Promise<ReviewState | null> {
  const state = given ?? await ctx.codeHost.readReviewState(url);
  if (state === null || !await endedWithoutReview(ctx, reviewer, url, state)) return state;
  return (await ctx.codeHost.readReviewState(url, { fresh: true })) ?? state;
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

/**
 * Takes in what the reviewer memory file says and the pool does not: a start `ticket:review` made, its `url@head` and its seat's head. The latest sighting of each instance is taken from the pool's copy or the file's, since `ticket:review` may have seen a second instance since this pool last wrote; one past the lease says nothing now, so it is neither taken in nor kept.
 * @param ctx the pool
 */
export function adoptRememberedReviewers(ctx: PoolContext): void {
  const { reviewerDropped, reviewerFile, reviewerMemory, reviewerRereviewed } = ctx;
  const { memory } = readReviewerMemory(reviewerFile);
  adoptStartedHeads(ctx, memory);
  for (const key of memory.rereviewed) if (!reviewerDropped.has(rereviewKey(key))) reviewerRereviewed.add(key);
  adoptWrittenHeads(ctx, memory);
  for (const [instance, at] of memory.seen) reviewerMemory.seen.set(instance, Math.max(at, reviewerMemory.seen.get(instance) ?? at));
  for (const [instance, at] of reviewerMemory.seen) if (ctx.now() - at >= REVIEW_LEASE_MS) reviewerMemory.seen.delete(instance);
  adoptUnclaimed(ctx, memory);
}

/**
 * Takes in the seats' `heads` that another process wrote to the file (HEY-341): one that differs from what the pool `ctx` last read or wrote there. A head the file still holds from then is old news: the pool's
 * own stands, a newer one and a seat it has since removed alike. Taking it would write the earlier head back, and the reviews of every later head would find no seat.
 */
function adoptWrittenHeads(ctx: PoolContext, { heads }: ReviewerMemory): void {
  for (const [label, head] of heads) if (ctx.reviewerFileHeads.get(label) !== head) ctx.reviewerMemory.heads.set(label, head);
  keepFileHeads(ctx, heads);
}

/** Keeps in the pool's `reviewerFileHeads` the `heads` the memory file now holds. */
function keepFileHeads({ reviewerFileHeads }: PoolContext, heads: ReadonlyMap<string, string>): void {
  reviewerFileHeads.clear();
  for (const [label, head] of heads) reviewerFileHeads.set(label, head);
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

/**
 * Every open pull request of the repositories the org holds gets its reviewer on each new head, whatever run it has (A11-119): a head whose checks have
 * settled green is started once, a head with a posted verdict is not, and a new head after requested changes is. It runs on the server's sweep, not on
 * `watchFeedback`, which reads only the pull requests of a watched run: one still running, one that ended `needs-human`, and one a person opened with no run
 * are all reviewed here. It queues no worker round, since a round is for a watched run. Runs only where there is a reviewer; what `ticket:review` started
 * is adopted first, so the two never start a second reviewer for one head. What a pull request showed is forgotten once it is no longer listed, unless a repository could not be listed: then it stays until the next sweep reads it.
 * @param ctx the pool
 */
export async function reviewNewHeads(ctx: PoolContext): Promise<void> {
  const { codeHost, reviewer, settings } = ctx;
  if (reviewer === undefined) return listWhileOff(ctx);
  adoptRememberedReviewers(ctx);
  const listed = new Set<string>();
  let unlisted = false;
  await goingOnWhileClaimsWait(ctx, async (take) => {
    for (const repository of reviewedRepositoriesOf(settings.clones, await warmOrigins(settings.clones))) {
      const urls = await codeHost.openPullUrlsOf(repository);
      if (urls === null) {
        unlisted = true;
        log(`${repository}: its open pull requests could not be listed, so their reviewers are looked at on the next sweep`);
        continue;
      }
      await reviewOpenUrls({ ctx, listed, urls, take });
    }
  });
  if (!unlisted) forgetUnlistedReads(ctx, listed);
  forgetMendedClaimProblems(ctx);
}

async function reviewOpenUrls({ ctx, listed, urls, take }: { ctx: PoolContext; listed: Set<string>; urls: readonly string[]; take: TakeLook }): Promise<void> {
  const { reviewer } = ctx;
  if (reviewer === undefined) return;
  for (const url of urls) {
    listed.add(url);
    await take(url, () => reviewOpenUrl(ctx, reviewer, url));
  }
}

/**
 * One open pull request, looked at by a sweep: its unposted verdict is said when it changes, since a verdict that stays unposted is one line, not one per sweep.
 * @param ctx the pool
 * @param reviewer the reviewer port
 * @param url the pull request's address
 */
async function reviewOpenUrl(ctx: PoolContext, reviewer: ReviewerPort, url: string): Promise<void> {
  const before = ctx.pullReads.get(url)?.unposted ?? null;
  leaveIfTaken(ctx, url, url);
  const pulled = await reviewPull(ctx, reviewer, url);
  if (pulled === null) { log(`${url}: its reviewer could not be checked, the next sweep asks again`); return; }
  if (pulled.unposted !== null && pulled.unposted !== before) log(`${url}: ${pulled.unposted}`);
}

/** Forgets what the pool `ctx` showed for pull requests no longer on the list `listed`: their reads, review waits, closed refusals and green sightings. */
function forgetUnlistedReads(ctx: PoolContext, listed: Set<string>): void {
  const { pullReads } = ctx;
  for (const url of [...pullReads.keys()]) if (!listed.has(url)) pullReads.delete(url);
  forgetReviewWaits(ctx, listed);
  forgetClosedRefusals(ctx, listed);
  for (const key of [...ctx.greenSeen.keys()]) if (!listed.has(splitHeadKey(key).url)) ctx.greenSeen.delete(key);
}

/** Forgets in `fit` the waits of the reviewers of pull requests that are no longer `open` (HEY-143), which are looked at no more. */
function forgetReviewWaits({ fit }: PoolContext, open: ReadonlySet<string>): void {
  const wanted = new Set([...open].map(reviewLabel));
  for (const label of [...fit.waits.keys()]) if (label.startsWith(reviewLabel("")) && !wanted.has(label)) fit.waits.delete(label);
}

/**
 * Forgets the claim problems no pull request has any more, so one that comes back is said again (A11-172).
 * @param ctx the pool
 */
function forgetMendedClaimProblems(ctx: PoolContext): void {
  const standing = new Set([...ctx.pullReads.values()].flatMap(({ unclaimed }) => (unclaimed === undefined ? [] : [`${CLAIM_PROBLEM}${unclaimed.reason}`])));
  for (const key of [...ctx.refusedHeads]) if (key.startsWith(CLAIM_PROBLEM) && !standing.has(key)) ctx.refusedHeads.delete(key);
}

/**
 * THE FIRST REVIEW OF A GREEN HEAD STARTS WITHIN 2 MINUTES OF ITS CHECKS GOING GREEN (A11-306). `reviewNewHeads` looks at everything about a pull request's reviewer, and its counts (the refusals that ask a person, A11-241, and the re-posts of a verdict, A11-83) are
 * counted per look, so it stays on the feedback cadence; this pass is on a minute and does one thing: it reads each open pull request's state, and looks at the ones whose head is green, has no review and has no reviewer started and no start refused, with the same
 * `reviewPull` and so the same start. A start it makes counts no refusal (`early`), and a head it left is looked at by `reviewNewHeads` as before, so the idle gap of a green head waiting for a sweep is at most this pass's cadence and nothing else changes.
 * A head owed a re-review that found no room is looked at too (HEY-143).
 * @param ctx the pool
 */
export async function startGreenReviewers(ctx: PoolContext): Promise<void> {
  const { codeHost, reviewer, settings } = ctx;
  if (reviewer === undefined) return;
  adoptRememberedReviewers(ctx);
  await goingOnWhileClaimsWait(ctx, async (take) => {
    for (const repository of reviewedRepositoriesOf(settings.clones, await warmOrigins(settings.clones))) {
      for (const url of (await codeHost.openPullUrlsOf(repository)) ?? []) await take(url, () => reviewGreenHead(ctx, url));
    }
  });
}

async function reviewGreenHead(ctx: PoolContext, url: string): Promise<void> {
  const { codeHost, refusedHeads, reviewer, reviewerStarted } = ctx;
  if (reviewer === undefined) return;
  const state = await codeHost.readReviewState(url);
  if (state === null) return;
  const key = `${url}@${state.head}`;
  const open = !reviewPostedAt(state.reviews, state.head) && !reviewerStarted.has(key) && !refusedHeads.has(key) && !ctx.reviewerMemory.carried.has(key);
  const due = ctx.fit.owed.has(key) || (open && (state.settled || await onlyApprovalRed(ctx, state)));
  if (!due) return;
  leaveIfTaken(ctx, url, url);
  await reviewPull(ctx, reviewer, url, { state, early: true });
}

/**
 * {@link startGreenReviewers} for the pull requests at `urls` alone, because a delivery named them (HEY-287): the same open lists, asked of their repositories only, and the same look. One that is not open in a reviewed repository is left.
 * @param ctx the pool
 * @param urls the pull requests the delivery named
 */
export async function startGreenReviewersOf(ctx: PoolContext, urls: readonly string[]): Promise<void> {
  const { reviewer, settings } = ctx;
  if (reviewer === undefined) return;
  adoptRememberedReviewers(ctx);
  await goingOnWhileClaimsWait(ctx, async (take) => {
    for (const repository of reviewedRepositoriesOf(settings.clones, await warmOrigins(settings.clones))) await reviewNamedIn(ctx, repository, { urls, take });
  });
}

/**
 * Looks at the green heads of the pull requests of `repository` that are open and among `urls`.
 * @param ctx the pool
 * @param repository `owner/name`
 * @param delivery what this look is made for
 * @param delivery.urls the pull requests the delivery named
 * @param delivery.take the sweep's way of taking a look
 */
async function reviewNamedIn(ctx: PoolContext, repository: string, { urls, take }: Readonly<{ urls: readonly string[]; take: TakeLook }>): Promise<void> {
  const named = urls.filter((url) => repositorySlugOf(url)?.toLowerCase() === repository.toLowerCase());
  if (named.length === 0) return;
  const open = (await ctx.codeHost.openPullUrlsOf(repository)) ?? [];
  for (const url of open.filter((listed) => named.some((asked) => samePull(asked, listed)))) await take(url, () => reviewGreenHead(ctx, url));
}

/**
 * Forgets the refusals of pull requests that are no longer open (A11-241), so a merged or closed pull request does not keep a run at Needs you, or `atomaut doctor` failing.
 * @param ctx the pool
 * @param open the `url`s of the pull requests still open
 */
function forgetClosedRefusals(ctx: PoolContext, open: ReadonlySet<string>): void {
  const { refusals } = ctx.reviewerMemory;
  const gone = [...refusals.keys()].filter((key) => !open.has(splitHeadKey(key).url));
  if (gone.length === 0) return;
  const closed = new Set(gone.map((key) => splitHeadKey(key).url));
  for (const key of gone) refusals.delete(key);
  rememberReviewers(ctx);
  for (const url of closed) showStartRefusals(ctx, url);
}

/**
 * The one line the board shows while some pull request cannot be claimed for review, or runs without a claim (A11-172), or null: only a machine with a reviewer on has one.
 * @param ctx the pool
 */
export const claimWarningOf = (ctx: PoolContext): string | null => (ctx.reviewerState === "on" ? claimWarning(ctx.pullReads.values()) : null);

/** The key under which a sweep remembers it said the open pull requests cannot be listed (it shares `refusedHeads`, whose keys are `url@head`, so it can name no head). */
const UNLISTABLE = "unlistable";

/**
 * WITH REVIEWS REQUIRED AND THE REVIEWER OFF (A11-161), the sweep still lists the open pull requests of the repositories the org holds, through the code host, so each shows "waiting on the
 * reviewer (off)": it reads no review and starts nothing. It lists only what the gate names (`reviewedRepositoriesOf`): where the gate does not load (the reason a reviewer may be off) it says so
 * once, and the runs' own pull requests still show the line from the queue (`pullReviewsOf`). Does nothing when reviews are not required: nothing extra is shown anywhere. A gate that does not load is said once, since it does not load the next time either. A repository that could not be listed keeps what it showed until the next sweep reads it.
 * @param ctx the pool
 */
async function listWhileOff(ctx: PoolContext): Promise<void> {
  const { codeHost, offPulls, settings } = ctx;
  if (ctx.reviewerState !== "off-required") return;
  let repositories: string[];
  try {
    repositories = reviewedRepositoriesOf(settings.clones, await warmOrigins(settings.clones));
  } catch (err) {
    if (!ctx.refusedHeads.has(UNLISTABLE)) log(`reviews are required and the reviewer is off, and the open pull requests cannot be listed for the board: ${messageOf(err).split("\n")[0]}`);
    ctx.refusedHeads.add(UNLISTABLE);
    return;
  }
  const listed = new Set<string>();
  let unlisted = false;
  for (const repository of repositories) {
    const urls = await codeHost.openPullUrlsOf(repository);
    if (urls === null) {
      unlisted = true;
      log(`${repository}: its open pull requests could not be listed, so the board looks again on the next sweep`);
      continue;
    }
    for (const url of urls) listed.add(url);
  }
  if (!unlisted) offPulls.clear();
  for (const url of listed) offPulls.add(url);
}

/**
 * The line each open pull request the board opened for a ticket on the queue reads as, with no read of GitHub: `text` for each, whatever phase its run is in (`boardPullsOf`).
 * @param ctx the pool
 * @param text the line each pull request reads as
 */
const queueLines = (ctx: PoolContext, text: string): [string, string][] => boardPullsOf(ctx.store.get(), ctx.settledPulls).map(({ url }): [string, string] => [url, text]);

/**
 * The review line of each open pull request, by its url, as the board words it (A11-119, A11-161). With a reviewer on, the review state the pool read. With reviews required and the reviewer
 * off, "waiting on the reviewer (off)" for each pull request the sweep listed and each of a run's. With no reviewer and no requirement, "awaiting your review" for each of a run's open pull
 * requests, and nothing else: people review there. A pull request of the board's that the reviewer has not read yet is listed too, so the map has every open pull request of every ticket in any phase.
 * @param ctx the pool
 */
export function pullReviewsOf(ctx: PoolContext): Record<string, string> {
  switch (ctx.reviewerState) {
    case "on": return Object.fromEntries([...queueLines(ctx, NOT_READ_LINE), ...[...ctx.pullReads].map(([url, read]): [string, string] => [url, pullReviewText(read)])]);
    case "off-required": return Object.fromEntries([...[...ctx.offPulls].map((url): [string, string] => [url, REVIEWER_OFF_LINE]), ...queueLines(ctx, REVIEWER_OFF_LINE)]);
    case "none": return Object.fromEntries(queueLines(ctx, AWAITING_PERSON_LINE));
  }
}

/**
 * The reviewers of pull requests that have merged or closed, and of the verdicts still awaiting a close, asked on the server's own sweep (every
 * `FEEDBACK_MS`), not on `watchFeedback`: a merged run leaves the watch, and a `ticket:review` reviewer has no run at all. Each pull request the pool
 * remembers, and each the session lists, has its state read: a merged or closed one is retired (its workspaces, then its checkout, then what is
 * remembered of it), while an open one is left, and one whose state cannot be read is asked again next sweep. A pull request whose head carries an approval is retired too, so what is remembered of it goes when it merges. What is remembered of a pull request is forgotten only once its workspaces and checkout are gone, so until then the next sweep retries it.
 * @param ctx the pool
 */
export async function releaseReviewers(ctx: PoolContext): Promise<void> {
  const { closing, codeHost, reviewer, reviewerRereviewed, reviewerStarted } = ctx;
  if (reviewer === undefined) return;
  for (const [key, ref] of [...closing]) {
    const answer = await reviewer.close(ref);
    if ("refusal" in answer) log(answer.refusal);
    if ("refusal" in answer || answer.state !== "busy") closing.delete(key);
  }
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
    forgetPull(ctx, url);
  }
}

/**
 * Drops what the pool remembers of a pull request: its `url@head` keys (started, resumed, re-posts, re-reviewed, looks, carried approvals) and any verdict still awaiting its close.
 * @param ctx the pool
 * @param url the pull request's address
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
