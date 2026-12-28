/** The status a run shows, the blockers that hold it back, and the blockers it stacks on. These read each other, so they stay in one module. */
import { blockersFailureNote } from "../../queue/start-reads.ts";
import { isParked, liveRunOf } from "../crashed-blockers.ts";
import { isAwaitingDeclaration, isDeclarationUnread } from "../declaration-wait.ts";
import { overlapWait } from "../overlap-hold.ts";
import { reservedBy } from "../overlap-reserve.ts";
import { isAwaitingNextPass, passOfRun } from "../plan-steps.ts";
import { pullAnswer } from "../pull-answer.ts";
import { isNotMerging, isReadyToMerge } from "../pull-readiness.ts";
import { isCompletedEarly, settledByPulls } from "../pull-settled.ts";
import { HANDED_BACK, type ViewBlocker, type ViewEntry } from "../view-types-and-filters.ts";
import type { RunStatus } from "../view-types-and-filters.types.ts";
import { isStoppedFor, doesNeverFinish, sequencedBlockers, stackBlockersOf, hasTicketWaitEnded, doesWaitEndIn } from "../waits-on.ts";
import { brokenAt, hasUnread, isBroken, liveWord, partialMergeOf, partialWord, arePullsMerged } from "./blocker-facts.ts";
import { isStackedOn, stackBaseOf } from "./blocker-stacking.ts";
import type { StackBase } from "./blocker-stacking.types.ts";

/**
 * Whether a blocker is done: the tracker completed it, or its run on the queue is Completed.
 * @param blocker the ticket the run waits on or stacks on
 * @param entries the board's runs
 */
function isDone(blocker: ViewBlocker, entries: readonly ViewEntry[]): boolean {
  if (blocker.state === "completed") return true;
  const run = entries.find((entry) => entry.ticket.key === blocker.key);
  return run !== undefined && run.phase === "finished" && runStatus(run) === "completed";
}

/**
 * The blockers a run starts on top of rather than waits for. A blocker not yet done is one the run can start on in its repository ({@link startingBaseOf}):
 * the run branches from the blocker's branch, and opens its pull request on the default branch once the blocker's has merged (HEY-184). A run with no repository
 * stacks on nothing, and a finished run is stacked on nothing any more.
 * @param entry the run
 * @param entries the board's runs
 */
export function stackedOn(entry: ViewEntry, entries: readonly ViewEntry[]): StackBase[] {
  if (entry.phase === "finished") return [];
  return stackBlockersOf(entry, entries).flatMap((blocker) => {
    const base = isDoneFor(entry, blocker, entries) || isFreedByStep(entry, blocker) ? null : startingBaseOf(entry, blocker, entries);
    return base === null ? [] : [base];
  });
}

/** Whether a merged step of `blocker` freed the run `entry` of it (HEY-530): the run starts on the default branch, which has the step, unless it is stacked already. PURE. */
const isFreedByStep = (entry: ViewEntry, blocker: ViewBlocker): boolean => brokenAt(entry, blocker)?.by === "step" && !isStackedOn(entry, blocker);

/**
 * What a run starts on for `blocker`, or null when it waits for it: {@link stackBaseOf}, and for a run not stacked on the blocker yet, only when that is the sole blocker still unfinished and the run is
 * not one that plans. A worktree is made from one branch, so it would lack the code of a second unfinished blocker. {@link stackedOn} and {@link blockersHolding} both read this, so they cannot disagree. PURE.
 * @param entry the run
 * @param blocker the ticket the run would start on
 * @param entries the board's runs
 */
function startingBaseOf(entry: ViewEntry, blocker: ViewBlocker, entries: readonly ViewEntry[]): StackBase | null {
  const base = stackBaseOf(entry, blocker, entries);
  if (base === null || isStackedOn(entry, blocker)) return base;
  if (entry.plan !== undefined || isStoppedFor(entry, blocker)) return null;
  const unfinished = sequencedBlockers(entry).filter((each) => isUnfinishedFor(entry, each, entries));
  return unfinished.length === 1 && unfinished[0].key === blocker.key ? base : null;
}

/** Whether `blocker` is not done for the run `entry`, over the runs `entries`: one its worker stopped for is until the tracker ends that wait, any other until it is done ({@link isDoneFor}) or the planner broke a wait cycle at it. PURE. */
const isUnfinishedFor = (entry: ViewEntry, blocker: ViewBlocker, entries: readonly ViewEntry[]): boolean =>
  (isStoppedFor(entry, blocker) ? !hasTicketWaitEnded(blocker.state) : !isBroken(entry, blocker) && !isDoneFor(entry, blocker, entries));

/**
 * Whether a blocker is done for a run: the tracker completed it, canceled it or marked it a duplicate ({@link doesWaitEndIn}: the last two will never finish, A11-497), else nothing holds it ({@link holdReason}) and either its
 * run on the queue is Completed ({@link isDone}) or its pull requests have merged ({@link arePullsMerged}), whatever its ticket's state says.
 * @param entry the run
 * @param blocker the ticket the run waits on or stacks on
 * @param entries the board's runs
 */
function isDoneFor(entry: ViewEntry, blocker: ViewBlocker, entries: readonly ViewEntry[]): boolean {
  if (doesWaitEndIn(blocker.state)) return true;
  return holdReason(entry, blocker, entries) === null && (isDone(blocker, entries) || arePullsMerged(blocker));
}

/**
 * Why a blocker that is not done holds a run, as a card says it in brackets after the blocker's key, or null when nothing here holds it. In this order: a live run holds, whatever its pull requests did so far ({@link liveRunOf});
 * a merged pull request that declared itself partial holds ({@link partialMergeOf}); a blocker whose run on the board is Completed holds nothing; and a blocker whose pull requests have merged ({@link arePullsMerged}) holds while
 * a body is unread, since it may say `Partial:`. A canceled or duplicate blocker holds nothing: it will never finish. The tracker's own word is checked before this. PURE.
 * @param entry the run
 * @param blocker the ticket the run waits on or stacks on
 * @param entries the board's runs
 */
export function holdReason(entry: ViewEntry, blocker: ViewBlocker, entries: readonly ViewEntry[]): string | null {
  if (doesNeverFinish(blocker.state)) return null;
  const live = liveRunOf(blocker.key, entries);
  if (live !== null) return liveWord(live);
  const remains = partialMergeOf(entry, blocker, entries);
  if (remains !== null) return partialWord(remains);
  if (isDone(blocker, entries) || !arePullsMerged(blocker)) return null;
  return hasUnread(entry, blocker) ? "its merged pull requests are not read yet" : null;
}

/**
 * The blockers still holding a queued run back, given every run on the queue. A blocker lets go once the tracker completes it, or, when it is on
 * the queue itself, once its run is completed, which its pull requests merging is enough for. Any blocker also lets go once its pull requests have
 * merged ({@link arePullsMerged}), whatever state its ticket is in: a ticket whose pull request said `Refs` stays In Progress after the merge (A11-154).
 * That lets go only a blocker nothing more is coming from ({@link holdReason}): one with a live run holds, whatever its pull requests so far did, and so does one whose merged pull request
 * declared itself partial (A11-206). A canceled or duplicate blocker lets go at once: it will never finish, so nothing it promised is worth waiting for, and the card says so ({@link releasedNote}, A11-497). Waiting is not on order: an unblocked run queued later starts first. A blocker the run can
 * start on ({@link stackedOn}) does not hold it back, whether or not the blocker's own run is still live. A queued run that plans is held by no blocker, since only the run that builds needs their code. A run the board stopped for a wait on other tickets is held by each of them until the tracker reads it completed, canceled or a duplicate, whether or not the tracker lists
 * it as a blocker yet, and is never stacked on it ({@link blockersOf}, {@link hasTicketWaitEnded}). A review round on a pull request that is open waits on none of its ticket's other blockers: the pull request exists, and
 * what the round answers (a review, a conflict, a removal from the merge queue) does not need them finished ({@link sequencedBlockers}).
 * A planner's round for a wait cycle waits on nothing, so its blockers add no wait and no cycle edge: it decides which blocker its ticket's run stops waiting on.
 * @param entry the run
 * @param entries the board's runs
 */
export function waitsOn(entry: ViewEntry, entries: readonly ViewEntry[]): ViewBlocker[] {
  return entry.phase === "queued" && entry.plan !== undefined ? [] : blockersHolding(entry, entries);
}

/**
 * The blockers a run cannot start building before: what {@link waitsOn} holds a run back by, and for a queued run that plans, which starts anyway, what its ticket still waits for. PURE.
 * @param entry the run
 * @param entries the board's runs
 */
export function blockersHolding(entry: ViewEntry, entries: readonly ViewEntry[]): ViewBlocker[] {
  if (entry.cycleRound !== undefined) return [];
  return sequencedBlockers(entry).filter((blocker) => isUnfinishedFor(entry, blocker, entries) && (isStoppedFor(entry, blocker) || startingBaseOf(entry, blocker, entries) === null));
}

/** The statuses of a run that waits on a review or a merge: the ones a board note (a stale block, a reviewer on a dialog, a reviewer herdr will not start) may turn into Needs you without taking the run's work from it. */
export const WAITS_ON_REVIEW: ReadonlySet<string> = new Set(["awaiting-review", "not-merging", "ready-to-merge", "published"]);

/**
 * Whether the board left a note on the run that asks a person without changing its work: a reviewer herdr refused twice to start, or a pull request approved and green that nothing merges.
 * @param entry the run
 */
export const hasBoardNote = (entry: ViewEntry): boolean => entry.reviewerRefused !== undefined || entry.mergeNote !== undefined;

/**
 * What a run with an open pull request that nobody has merged reads: Awaiting review, except that a pull request approved at its head with green checks that nothing merges for 15 minutes (`NOT_MERGING_MINUTES`) reads
 * "Approved, not merging", since waiting for a review is not what it does. A draft is left out: its Approve is what it waits for. Ready to merge is left as it is: Approve and Publish are offered from it.
 * @param entry the run
 */
const awaitingReview = (entry: ViewEntry): RunStatus => (isNotMerging(entry) ? "not-merging" : "awaiting-review");

/**
 * What the board shows of a run's status: {@link workStatus}, except that a run waiting on a review or a merge whose reviewer herdr refused twice to start (`reviewerRefused`) reads Needs you, since the board retries on
 * every sweep and only a person can mend what herdr says; so does one with a pull request approved and green that nothing has merged for an hour, or that installs a repository's first merge flow (`mergeNote`). It is a NOTE on the run and not a change of its work: whether the board watches the run, offers Approve or Publish, or resumes its worker is decided by
 * `workStatus`, so a refused reviewer does not stop the board answering feedback on the pull request. A run that stopped on a block the reviewer is looking at again (`rereviewing`) reads Awaiting review: a person owes nothing until that review ends.
 * @param entry the run
 * @param entries the board's runs
 */
export function runStatus(entry: ViewEntry, entries: readonly ViewEntry[] = []): RunStatus {
  const status = workStatus(entry, entries);
  if (status === "needs-you" && entry.rereviewing !== undefined) return "awaiting-review";
  return entry.phase === "finished" && hasBoardNote(entry) && WAITS_ON_REVIEW.has(status) ? "needs-you" : status;
}

/**
 * A talk session that holds its pane: its agent is starting or running in it, or waits there for the person (parked). A queued one holds none yet.
 * @param entry the run
 */
export const isTalking = (entry: ViewEntry): boolean => entry.talk === true && entry.phase !== "queued" && (entry.phase !== "finished" || isParked(entry));

/** Whether the run `entry` is held on files: by an overlap with a run that holds them, or by the reservation of an older run (A11-556). `entries` is the queue. PURE. */
export const isHeldOnFiles = (entry: ViewEntry, entries: readonly ViewEntry[]): boolean => overlapWait(entry, entries) !== null || reservedBy(entry, entries) !== null;

/**
 * Whether a queued run waits on no ticket that blocks it, its plan could be read, no session holds it back, and its repository is not held, so an overlap alone may hold it. PURE.
 * @param entry the run
 * @param entries the board's runs
 */
export const isUnblockedByTicket = (entry: ViewEntry, entries: readonly ViewEntry[]): boolean =>
  entry.pathsFailure === undefined && blockersFailureNote(entry) === null && entry.sessionWait === undefined && entry.repoHold === undefined && waitsOn(entry, entries).length === 0;

/**
 * Whether a queued run is held back: by a ticket that blocks it, by a path another run holds, by a plan that could not be downloaded, or by a held repository. PURE.
 * @param entry the run
 * @param entries the board's runs
 */
const isQueuedHeld = (entry: ViewEntry, entries: readonly ViewEntry[]): boolean =>
  !isUnblockedByTicket(entry, entries) || isHeldOnFiles(entry, entries);

/**
 * A run's status. A queued run is blocked while a ticket that blocks it is not done, and cannot be stacked on (`entries` is the whole queue, for {@link waitsOn}),
 * or while it waits on a path another run holds ({@link overlapWait}), or while its plan cannot be downloaded (`pathsFailure`). The
 * tracker's word wins once the run has finished: a ticket it completed is done and one it canceled is cancelled, whatever the run ended in. Then
 * its pull requests, whatever the outcome was: Linear completes a ticket on a merge only where its team's workflow says so, so a run whose pull requests
 * merged is done even while its ticket is still in progress, unless its worker declared them partial: then the ticket is not done, and the run needs a person where
 * the board did not queue the next step, except between passes of a repeating step, when it is Waiting ({@link isAwaitingNextPass}). A ticket the tracker completed while the run's work was partial needs a person too, ahead of the tracker's word, unless a person completed it
 * ({@link isCompletedEarly}). Before either, the outcome decides, except that a `needs-human` run whose pull request
 * was answered or approved is awaiting its review, not asking ({@link pullAnswer}). It never answers Publishing: that is {@link shownStatus}'s. Ignores `reviewerRefused`: that is {@link runStatus}'s note.
 * @param entry the run
 * @param entries the board's runs
 */
export function workStatus(entry: ViewEntry, entries: readonly ViewEntry[] = []): RunStatus {
  const unfinished = unFinishedStatus(entry, entries);
  if (unfinished !== null) return unfinished;
  const tracker = finishedTrackerStatus(entry);
  if (tracker !== null) return tracker;
  const parked = parkedStatus(entry);
  if (parked !== null) return parked;
  return outcomeStatus(entry);
}

/**
 * The status of a run that has not finished, or null once it has: queued is held or blocked, and one parked on an allowance, a login hold, a wait, a
 * talk, a plan or a review reads as that, never In progress.
 * A talk session is Talking, never Planning, though it carries its planning run's `plan`. One whose agent is blocked on a person still needs them.
 * A run parked on a wait its worker declared, or on background work, is Waiting and never In progress: nothing is at work in it. A stalled note carries no `waiting`, so it stays In progress, flagged.
 * A run whose worker is out of Claude allowance is Waiting, never Needs you nor In progress: it waits for the reset, and nothing is asked of a person.
 * @param entry the run
 * @param entries the board's runs, for a queued ticket's holder
 */
function unFinishedStatus(entry: ViewEntry, entries: readonly ViewEntry[]): RunStatus | null {
  if (entry.phase === "queued") return isQueuedHeld(entry, entries) ? "blocked" : "queued";
  if (entry.phase !== "finished" && entry.allowance !== undefined) return "waiting";
  if (entry.phase !== "finished" && entry.loginHeld !== undefined) return "waiting";
  if (entry.phase !== "finished") return runningStatus(entry);
  return null;
}

/** The status of a run that has not finished, from what it is doing.
 * @param entry the run */
function runningStatus(entry: ViewEntry): RunStatus {
  if (entry.waiting) return "needs-you";
  if (isTalking(entry)) return "talking";
  if (entry.working?.waiting === true) return "waiting";
  if (entry.plan) return "planning";
  if (entry.review) return "reviewing";
  return "working";
}

/**
 * The status a finished run's tracker or pull requests decide, or null while they decide none: a ticket completed early or by the tracker, canceled or
 * duplicated, and pull requests that settled the run -- a partial one that merged asks a person or waits for the next pass, and a pass of a repeating step whose pull requests all closed
 * asks a person once the board handed it back at its limit of passes that merged nothing. `entry` is the finished run.
 * The tracker's integration completed a ticket whose work is partial, and the board could not put it back: a person is asked, ahead of the tracker's word.
 * A pull request declared partial that merged does not finish the run: the board queued the next step in its place, or, where it could not, a person is asked. A merged pass of a repeating step asks nobody while the run is live.
 * Until the merged bodies are read the run is Waiting, and a person is asked only when the read failed or is overdue, or the run needs one for its own reason (HEY-408).
 * @param entry the finished run
 */
function finishedTrackerStatus(entry: ViewEntry): RunStatus | null {
  if (isCompletedEarly(entry)) return "needs-you";
  if (entry.trackerState === "completed") return "completed";
  if (entry.trackerState === "canceled" || entry.trackerState === "duplicate") return "cancelled";
  if (isDeclarationUnread(entry)) return isAwaitingDeclaration(entry) ? "waiting" : "needs-you";
  const settled = settledByPulls(entry);
  if (settled === "completed" && entry.partial !== undefined) return isAwaitingNextPass(entry) ? "waiting" : "needs-you";
  if (settled === "cancelled" && entry.handedBack !== undefined && passOfRun(entry) !== null) return "needs-you";
  if (settled !== null) return settled;
  return null;
}

/**
 * The status a finished run parked on a person reads as, or null while it is parked on none: a talk session still holding its pane, a ticket the planner
 * waits on, or a run the board handed back. `entry` is the finished run.
 * A parked talk session waiting for the person in its terminal is not Talking once settled, whatever pane it still holds.
 * The planner marked the run as waiting on another ticket: nothing is asked of a person, and a round starts when that ticket's pull request merges.
 * The board stopped answering a run's red checks or feedback on its own and handed it to a person, whatever the run ended on: Respond starts again.
 * @param entry the finished run
 */
function parkedStatus(entry: ViewEntry): RunStatus | null {
  if (isTalking(entry)) return "talking";
  if (entry.waitingOnTicket !== undefined) return "waiting";
  if (entry.handedBack !== undefined) return "needs-you";
  return null;
}

/**
 * The status a finished run's outcome decides: a draft or ready pull request awaits review or reads Published, a reviewed one is Ready to merge only where
 * it is approved and green at its head, and the rest reads as its outcome says. `entry` is the finished run.
 * A ready-pr run is never Ready to merge, but a machine that publishes before review posts it, and once posted it reads Published as a reviewed run does.
 * A reviewed outcome says the worker's feedback round ended, not that GitHub would merge: the pull requests have to be approved at their head and green there.
 * @param entry the finished run
 */
function outcomeStatus(entry: ViewEntry): RunStatus {
  const kind = entry.outcome?.kind ?? "";
  if (kind === "draft-pr") return "awaiting-review";
  if (kind === "ready-pr") return entry.published ? "published" : awaitingReview(entry);
  if (kind === "reviewed") return reviewedStatus(entry);
  if (kind === "needs-human" && pullAnswer(entry) !== null) return awaitingReview(entry);
  if (HANDED_BACK.has(kind)) return "needs-you";
  if (kind === "checked") return "checked";
  if (kind === "done") return "completed";
  return kind === "stopped" ? "cancelled" : "failed";
}

/** The status of a run whose outcome is reviewed: published, ready to merge, or awaiting review.
 * @param entry the run */
function reviewedStatus(entry: ViewEntry): RunStatus {
  if (entry.published) return "published";
  return isReadyToMerge(entry) ? "ready-to-merge" : awaitingReview(entry);
}
