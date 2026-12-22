// @ts-check
// module: the reviewers the pool starts for its pull requests -- started once per head, their verdicts posted and closed, and retired with their pull requests
//
// EVERY NEW HEAD OF AN OPEN PULL REQUEST GETS A REVIEWER, WHATEVER RUN IT HAS (A11-119). `reviewNewHeads` looks at every open pull request of the repositories
// the org holds on the server's sweep, so a run still running, one that ended `needs-human`, one with no run, and a pull request a person opened are all
// reviewed. `reviewerLines` does the same for the pull requests of a watched run, on `watchFeedback`, and adds the round a requested change asks for. Both go
// through `reviewPull`, so there is one start rule: a head is started once (`reviewerStarted`, recorded before the start), and never when a review is already
// posted on it.
//
// A REPLY TO A BLOCK GETS ONE RE-REVIEW OF THE SAME HEAD (A11-156). A head with the reviewer's `not convinced` review and no new commit stays blocked, and a worker that answers the review in a comment
// (correctly, "not a defect in this diff") had nobody reading it. When the worker's own account, or a person the org declares, replies after the block, `rereviewFor` starts the reviewer once more for that head
// with the replies in its brief, and records it (`reviewerRereviewed`, before the start). No commit is needed to get a review. A RE-REVIEW THAT ENDS WITHOUT POSTING ITS VERDICT IS RETRIED AS A FIRST REVIEW IS (HEY-145): the head still carries the review it answers, so what counts is what was posted since the re-review started (`pool-rereview-unposted.ts`).
//
// A FINDING ANSWERED WITHOUT A COMMIT IS RE-REVIEWED WHEN SOMETHING NEW ANSWERS IT (A11-235). A description edit is not a new head, and a worker that fixes a finding by editing the description (and replies, or not) left the head blocked. Each start of the
// reviewer for a head records a LOOK (`reviewerMemory.looks`): the time and the pull request body it started with. A blocked head is re-reviewed when its body now differs from the last look's, or a trusted reply came after both the block and the last
// look, and the brief carries the changed lines and the replies. That takes something new each time, and for a pull request a run holds, each re-review is one of the run's rounds (`countRereview`), started only once its worker has
// stopped working, in whatever state the run is (`mayRereview`, A11-274), and while a round is left: a dispute ends at the cap, with the cap round's deciding agent (A11-495), or handed to a person when the board does not watch the run. A `needs a decision` a person has answered, posted or refused by the door at an equal patch (HEY-146), is held to no round (HEY-100, `rereviewFor`).

import {
  reviewerLogin, reviewedRepositoriesOf, type ReviewerPort, type ReviewState, reviewPostedAt,
  reviewVerdict, warmOrigins,
} from "./reviewer-port.ts";
import { log, messageOf, update } from "./pool-state.ts";
import { onlyApprovalRed, rerunCoveredRefusal, startedOnApprovalRedWords } from "./pool-approval-coverage.ts";
import { type Entry } from "./queue/queue-entries-and-outcomes.ts";
import { recordVerdictNotPosted } from "./queue/queue-transitions.ts";
import { mayRereviewDecision } from "./queue/queue-rereview.ts";
import { type PoolContext } from "./pool-context.ts";
import {
  AWAITING_PERSON_LINE, claimWarning, NOT_READ_LINE, pullReviewText, REVIEWER_OFF_LINE,
} from "./board-view/pull-review-state.ts";
import { boardPullsOf } from "./kept-pulls.ts";
import { heldBy, recordRefusedRereview } from "./pool-standoff.ts";
import { fileWrittenSince, type UnpostedRereview, unpostedRereviewOf } from "./pool-rereview-unposted.ts";
import {
  adoptRememberedReviewers, forgetAttempts, isRefusedOverEarlier, keepFirstDecisions,
  promptAgain, rememberReviewers, repliesAfter, reviewLabel, startWith,
} from "./pool-reviewers-m1.ts";
import type { ReviewedHead, StartAnswer } from "./pool-reviewers-m1.ts";
import {
  closeEndedReviewer, closeRefusedReviewer, firstReviewKind, forgetUnlistedReads, greenSeenOf,
  keepRefusedAsk, keepRefusedOver, readForLook, refusalsOf, showStartRefusals, stoppedDialog,
  tookOverOf, unclaimedNoteOf, waitsForRoom,
} from "./pool-reviewers-m2.ts";
import type { FreshStart, StuckDialog, VerdictCycle } from "./pool-reviewers-m2.ts";
import { WORKER_AT_WORK, answersToKeptAsk, awaitsAnswer, closeAnsweredReviewer, forgetMendedClaimProblems, isAnotherCycles, leavesPaneIdle, oneLookAtATime, pullReadOf, rereviewInPlace, restartRefusalsOf, sayClaimProblem, startAgain, startOnLookingAgain, startedOf, unpostedVerdict } from "./pool-reviewers-m3.ts";
export { decisionsSinceReview, namedCommitOf, oneLookAtATime, rereviewOnAsk, reviewerLooksAgain } from "./pool-reviewers-m3.ts";
export { MAX_REPOST_ATTEMPTS, VERDICT_RETRY_MS, sayOnce, showStartRefusals } from "./pool-reviewers-m2.ts";
export { REVIEW_START_LIMIT_MS, adoptRememberedReviewers, briefOf, forgetPull, isRefusedOverEarlier, recordReview, releaseReviewers, rememberReviewers, rereviewAgain } from "./pool-reviewers-m1.ts";
export type { ReviewedHead } from "./pool-reviewers-m1.ts";

/**
 * The reviewer for each open pull request of a watched run, when the machine starts one (`reviewPull`): the first `not-convinced` verdict on each head asks
 * the worker to answer it (`reviewerResumed`). Returns the lines a round's brief says it answers, and none for `convinced` or a head with no verdict yet.
 * A reviewer that ended without its verdict on the pull request is looked at first (`unpostedVerdict`), so a reviewer started in this watch is not judged
 * before it has begun. The run records what is still not posted (`verdictNotPosted`), and that is cleared once every pull request has its verdict.
 */
export async function reviewerLines(ctx: PoolContext, entry: Entry, urls: readonly string[]): Promise<string[]> {
  const { reviewer, reviewerResumed } = ctx;
  if (reviewer === undefined) return [];
  const lines: string[] = [];
  const unposted: { said: string; retryAt?: number }[] = [];
  for (const url of urls) {
    const pulled = await reviewPull(ctx, reviewer, url);
    if (pulled === null) {
      log(`${url}: its reviewer could not be checked, the next watch asks again`);
      continue;
    }
    const { state, unposted: said } = pulled;
    const key = `${url}@${state.head}`;
    if (said !== null) unposted.push({ said, retryAt: ctx.reviewerReposts.get(key)?.retryAt });
    if (reviewVerdict(state.reviews, state.head) === "not-convinced" && !reviewerResumed.has(key)) {
      reviewerResumed.add(key);
      rememberReviewers(ctx);
      lines.push(`${reviewerLogin()} requested changes on ${url} at ${state.head}: fix what its review found, then push.`);
    }
  }
  // Said on the run when it changes, so the board shows what is not posted and the log says it once. The retry is the run's only when every head it says has one (A11-485): a head with none is waiting on nothing the pool does.
  const said = unposted.length > 0 ? unposted.map((each) => each.said).join("; ") : undefined;
  const retries = unposted.flatMap((each) => (each.retryAt === undefined ? [] : [each.retryAt]));
  const retryAt = said !== undefined && retries.length === unposted.length ? Math.min(...retries) : undefined;
  if (said !== entry.verdictNotPosted || retryAt !== entry.verdictRetryAt) {
    if (said !== undefined && said !== entry.verdictNotPosted) log(`${entry.ticket.key}: ${said}`);
    update(ctx, (queue) => recordVerdictNotPosted(queue, entry.ticket.key, said, retryAt));
  }
  return lines;
}

/**
 * One open pull request at its current head, as the pool looks at it (A11-119): a posted verdict is remembered, a reviewer that ended without one is looked
 * at (`unpostedVerdict`), a head whose checks have settled green gets its reviewer once (`startFor`), and a posted verdict closes its reviewer. What it
 * read is kept for the board (`pullReads`). Returns the state read and the verdict not posted, or null when GitHub did not say, which the caller says.
 * A wait to fit the host is dropped as the look begins, and whatever still wants a reviewer asks again in it (HEY-143).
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
  const { carried, posted } = await refusalsOf(on);
  const unposted = await unpostedOf(on, { posted });
  // A head whose checks have not settled green gets no reviewer yet: this look passes it by, and the next one asks again. Nor does a pull request GitHub
  // does not show open: a merged one's memory is forgotten once it is retired (`releaseReviewers`), and a tracker that still reads it open must not start a
  // reviewer for it again. A new head after requested changes has no posted review, so it is started here.
  const startable = !posted && !ctx.reviewerStarted.has(key) && (state.settled || await onlyApprovalRed(ctx, state));
  greenSeenOf(on, { posted, startable });
  const first = await firstStartOf(on, { startable, early: given.early });
  await closeAnsweredReviewer(ctx, reviewer, url, state);
  // A re-review the verdict door refused leaves its result on the run and on the pull request (A11-290), before another look at the head is asked for.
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
  // Whatever this look did to the refusals, the card follows it (A11-241). Asked on every look, so a run that was not finished when its refusal came or went is brought into line once it is.
  showStartRefusals(ctx, url);
  await rerunCoveredRefusal(ctx, url, state);
  return { state, unposted };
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
 * The dialog a reviewer is stuck on at the head of `on`, as the pool's read carries it (A11-221): a reviewer started for the head with no review posted on it
 * yet, or one re-reviewing a head its block stands on, is helped past a dialog once, when `reviewing` says a reviewer is live for the head and `posted` says
 * its verdict is owed.
 */
async function dialogOf(on: ReviewedHead, { reviewing, posted }: Readonly<{ reviewing: boolean; posted: boolean }>): Promise<string | null> {
  const { ctx, reviewer, url, state } = on;
  const head = state.head;
  const key = `${url}@${head}`;
  // A reviewer started for this head with no review posted on it yet, or one re-reviewing a head its block stands on, may be stopped on a dialog (A11-221).
  // A reviewer started before its head's approval was carried has no review of its own posted, so it is still helped past a dialog (A11-482).
  const mayShowDialog = ctx.reviewerStarted.has(key) && (!reviewPostedAt(state.reviews, head) || ctx.reviewerRereviewed.has(key));
  const stuck = reviewing && mayShowDialog ? await stoppedDialog(ctx, reviewer, url, { pr: url, head }) : null;
  return stuck === null ? null : await freshReviewerOnce(ctx, reviewer, { url, state, stuck, owed: !posted });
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

/** Starts the fresh re-review of the head of `on` that stands in for `owed`, unless it is to wait; `how` is what the cycle asks of the start. */
async function startFreshRereview(on: ReviewedHead, owed: UnpostedRereview, how: FreshStart): Promise<StartAnswer> {
  const { ctx, reviewer, url, state } = on;
  const held = heldBy(ctx, url);
  const started = held !== undefined && !mayRereviewDecision(held) ? WORKER_AT_WORK
    : await startOnLookingAgain(on, { posted: owed.posted, stillOwed: how.stillOwed }, () => rereviewInPlace({ ...on, fresh: { counts: how.counts } }, owed.answered));
  if (leavesPaneIdle(started)) await closeEndedReviewer(reviewer, { pr: url, head: state.head });
  return started;
}

/** The first review of a head, whose refusals of herdr's count toward asking a person (A11-241). `how` says whether it replaces a retired reviewer, for the reviewer figures (A11-519). */
export async function startFor(ctx: PoolContext, reviewer: ReviewerPort, url: string, state: ReviewState, how: Readonly<{ restarts?: true }> = {}): Promise<StartAnswer> {
  if (await waitsForRoom({ ctx, reviewer, url, state })) return NO_ROOM;
  return startWith(ctx, reviewer, url, state.head, { ...await firstReviewKind(ctx, url, state), ...how, counts: true });
}

/** What a start the host has no room for answers. */
const NO_ROOM: StartAnswer = { refusal: null, tookOver: null, skipped: "fit" };

/** The first review of a head, started by the early pass of green heads (A11-306): the same start, whose refusals count nothing, since the full sweep counts them. */
async function startEarlyFor(ctx: PoolContext, reviewer: ReviewerPort, url: string, state: ReviewState): Promise<StartAnswer> {
  if (await waitsForRoom({ ctx, reviewer, url, state })) return NO_ROOM;
  return startWith(ctx, reviewer, url, state.head, { ...await firstReviewKind(ctx, url, state), counts: false });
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
 * Every open pull request of the repositories the org holds gets its reviewer on each new head, whatever run it has (A11-119): a head whose checks have
 * settled green is started once, a head with a posted verdict is not, and a new head after requested changes is. It runs on the server's sweep, not on
 * `watchFeedback`, which reads only the pull requests of a watched run: one still running, one that ended `needs-human`, and one a person opened with no run
 * are all reviewed here. It queues no worker round, since a round is for a watched run. Runs only where there is a reviewer; what `ticket:review` started
 * is adopted first, so the two never start a second reviewer for one head.
 */
export async function reviewNewHeads(ctx: PoolContext): Promise<void> {
  const { codeHost, reviewer, settings } = ctx;
  if (reviewer === undefined) return listWhileOff(ctx);
  adoptRememberedReviewers(ctx);
  const listed = new Set<string>();
  let unlisted = false;
  for (const repository of reviewedRepositoriesOf(settings.clones, await warmOrigins(settings.clones))) {
    const urls = await codeHost.openPullUrlsOf(repository);
    if (urls === null) {
      unlisted = true;
      log(`${repository}: its open pull requests could not be listed, so their reviewers are looked at on the next sweep`);
      continue;
    }
    await reviewOpenUrls({ ctx, listed, urls });
  }
  // A pull request no longer open is no longer shown, unless a repository could not be listed: then what it showed stays until the next sweep reads it.
  if (!unlisted) forgetUnlistedReads(ctx, listed);
  forgetMendedClaimProblems(ctx);
}

async function reviewOpenUrls({ ctx, listed, urls }: { ctx: PoolContext; listed: Set<string>; urls: readonly string[]; }): Promise<void> {
  const { pullReads, reviewer } = ctx;
  if (reviewer === undefined) return;
  for (const url of urls) {
    listed.add(url);
    const before = pullReads.get(url)?.unposted ?? null;
    const pulled = await reviewPull(ctx, reviewer, url);
    if (pulled === null) { log(`${url}: its reviewer could not be checked, the next sweep asks again`); continue; }
    // Said when it changes: a verdict that stays unposted is one line, not one per sweep.
    if (pulled.unposted !== null && pulled.unposted !== before) log(`${url}: ${pulled.unposted}`);
  }
}

/**
 * THE FIRST REVIEW OF A GREEN HEAD STARTS WITHIN 2 MINUTES OF ITS CHECKS GOING GREEN (A11-306). `reviewNewHeads` looks at everything about a pull request's reviewer, and its counts (the refusals that ask a person, A11-241, and the re-posts of a verdict, A11-83) are
 * counted per look, so it stays on the feedback cadence; this pass is on a minute and does one thing: it reads each open pull request's state, and looks at the ones whose head is green, has no review and has no reviewer started and no start refused, with the same
 * `reviewPull` and so the same start. A start it makes counts no refusal (`early`), and a head it left is looked at by `reviewNewHeads` as before, so the idle gap of a green head waiting for a sweep is at most this pass's cadence and nothing else changes.
 * A head owed a re-review that found no room is looked at too (HEY-143).
 */
export async function startGreenReviewers(ctx: PoolContext): Promise<void> {
  const { codeHost, reviewer, settings } = ctx;
  if (reviewer === undefined) return;
  adoptRememberedReviewers(ctx);
  for (const repository of reviewedRepositoriesOf(settings.clones, await warmOrigins(settings.clones))) {
    for (const url of (await codeHost.openPullUrlsOf(repository)) ?? []) {
      await reviewGreenHead(ctx, url);
    }
  }
}

async function reviewGreenHead(ctx: PoolContext, url: string): Promise<void> {
  const { codeHost, refusedHeads, reviewer, reviewerStarted } = ctx;
  if (reviewer === undefined) return;
  const state = await codeHost.readReviewState(url);
  if (state === null) return;
  const key = `${url}@${state.head}`;
  const open = !reviewPostedAt(state.reviews, state.head) && !reviewerStarted.has(key) && !refusedHeads.has(key) && !ctx.reviewerMemory.carried.has(key);
  const due = ctx.fit.owed.has(key) || (open && (state.settled || await onlyApprovalRed(ctx, state)));
  if (due) await reviewPull(ctx, reviewer, url, { state, early: true });
}

/** The one line the board shows while some pull request cannot be claimed for review, or runs without a claim (A11-172), or null: only a machine with a reviewer on has one. */
export const claimWarningOf = (ctx: PoolContext): string | null => (ctx.reviewerState === "on" ? claimWarning(ctx.pullReads.values()) : null);

/** The key under which a sweep remembers it said the open pull requests cannot be listed (it shares `refusedHeads`, whose keys are `url@head`, so it can name no head). */
const UNLISTABLE = "unlistable";

/**
 * WITH REVIEWS REQUIRED AND THE REVIEWER OFF (A11-161), the sweep still lists the open pull requests of the repositories the org holds, through the code host, so each shows "waiting on the
 * reviewer (off)": it reads no review and starts nothing. It lists only what the gate names (`reviewedRepositoriesOf`): where the gate does not load (the reason a reviewer may be off) it says so
 * once, and the runs' own pull requests still show the line from the queue (`pullReviewsOf`). Does nothing when reviews are not required: nothing extra is shown anywhere.
 */
async function listWhileOff(ctx: PoolContext): Promise<void> {
  const { codeHost, offPulls, settings } = ctx;
  if (ctx.reviewerState !== "off-required") return;
  let repositories: string[];
  try {
    repositories = reviewedRepositoriesOf(settings.clones, await warmOrigins(settings.clones));
  } catch (err) {
    // Said once, not on every sweep: the gate that does not load does not load the next time either.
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
  // A repository that could not be listed keeps what it showed until the next sweep reads it.
  if (!unlisted) offPulls.clear();
  for (const url of listed) offPulls.add(url);
}

/** The line each open pull request the board opened for a ticket on the queue reads as, with no read of GitHub: `text` for each, whatever phase its run is in (A11-286, `boardPullsOf`). */
const queueLines = (ctx: PoolContext, text: string): [string, string][] => boardPullsOf(ctx.store.get(), ctx.settledPulls).map(({ url }): [string, string] => [url, text]);

/**
 * The review line of each open pull request, by its url, as the board words it (A11-119, A11-161). With a reviewer on, the review state the pool read. With reviews required and the reviewer
 * off, "waiting on the reviewer (off)" for each pull request the sweep listed and each of a run's. With no reviewer and no requirement, "awaiting your review" for each of a run's open pull
 * requests, and nothing else: people review there.
 */
export function pullReviewsOf(ctx: PoolContext): Record<string, string> {
  switch (ctx.reviewerState) {
    // A pull request of the board's the reviewer has not read yet is listed too, so the map has every open pull request of every ticket in any phase (A11-286).
    case "on": return Object.fromEntries([...queueLines(ctx, NOT_READ_LINE), ...[...ctx.pullReads].map(([url, read]): [string, string] => [url, pullReviewText(read)])]);
    case "off-required": return Object.fromEntries([...[...ctx.offPulls].map((url): [string, string] => [url, REVIEWER_OFF_LINE]), ...queueLines(ctx, REVIEWER_OFF_LINE)]);
    case "none": return Object.fromEntries(queueLines(ctx, AWAITING_PERSON_LINE));
  }
}

