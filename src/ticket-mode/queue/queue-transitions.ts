import { withoutKeys } from "../../lib/values/without-keys.ts";
import { overlapWait } from "../board-view/file-holds/overlap-hold.ts";
import { reservedBy } from "../board-view/file-holds/overlap-reserve.ts";
import { listedOpenPulls } from "../board-view/pull-requests/listed-pulls.ts";
import { conflictingPulls } from "../board-view/pull-requests/pull-conflict.ts";
import { runActions } from "../board-view/pull-status-and-notes/run-actions.ts";
import { waitsOn } from "../board-view/pull-status-and-notes/status-and-holds.ts";
import { openPulls } from "../board-view/view-types-and-filters.ts";
import { isParked } from "../board-view/waits/crashed-blockers.ts";
import { conflictLine, conflictsIn } from "../worker-files/worker-files.ts";
import { respondRefusal } from "./person-actions/queue-respond-refusal.ts";
import type { Entry, Queue } from "./queue-entries-and-outcomes.ts";
import { find, isLive, isReviewable, isWriterLive, LIVE, replace } from "./queue-entries-and-outcomes.ts";
import { reviewRound } from "./queue-entries-and-outcomes/resumed-rounds.ts";
import type { HoldOptions, ObservedStatus, RespondOptions, RunningPlace, StartAnywayOptions, StartingOptions } from "./queue-transitions.types.ts";
import { lastTerminalOf } from "./queue-transitions/run-endings.ts";
import { loggedPersonRound } from "./rounds/queue-person-round.ts";
import { logEvent, shortReason } from "./run-log.ts";
import { isSlotFree, restartSlotClock, withoutSlotMark } from "./waits/slot-free-wait.ts";
import { startAnywayRefusal } from "./waits/start-anyway-refusal.ts";
export { checkRound, conflictRound, feedbackRound, keepCheckHeads, recordCheckHeads } from "./queue-transitions/feedback-rounds.ts";
export { markPublishRunning, markPublishStarting, observePublish, publishDone, publishFailed, queuePublish } from "./queue-transitions/publish-runs.ts";
export { completableRuns, recordBlockers, recordHeads, recordPaths, recordPathsFailure, recordProjectRepos, recordPullFiles, recordPullStates, recordRetargets, recordStackBase, recordTrackerStates, recordVerdictNotPosted, unreadBlockerKeys, unreadPaths, unsettledKeys, withoutForgotten } from "./queue-transitions/recorded-reads.ts";
export { finish, park } from "./queue-transitions/run-endings.ts";
export { hasRoundsLeft, MAX_FEEDBACK_ROUNDS } from "./rounds/queue-round-cap.ts";
export { isPathsUnread } from "./waits/start-reads.ts";



/**
 * A person asked the worker to answer the current feedback on a finished run's open pull requests, whatever its outcome ended on: Ready to merge, Published,
 * handed back after the board's own rounds, needs-human, crashed, or ready for review. The ticket goes back on the queue, at the end, as a review round that
 * resumes the same worker, and the count of the board's own rounds begins again, so watching carries on after it. A run handed back for a conflict carries the
 * conflict lines, and so does one whose open pull request the watch read as conflicting, so its round merges the base in first. A run whose pull requests are drafts is approved, which marks them ready and starts the
 * same round. Throws, naming why, for a run Respond cannot act on ({@link respondRefusal}), so the board says it. A parked run is the pool's: it closes the
 * run's workspace, then asks this. `foundOnHost` is the open pull requests the code host holds for the ticket that the run's record does not: a run whose record holds no
 * open pull request answers those instead of being refused, so a crash that emptied the record does not leave a pull request nobody can respond on.
 * A pull request found only on the code host is not approved in place of a run's recorded drafts, so a run that ended on drafts takes none of them.
 * @param queue the board's queue
 * @param key the ticket of the run to answer
 * @param options the time of the answer, and the open pull requests the code host holds for the ticket
 * @param options.now the time of the answer
 * @param options.foundOnHost the open pull requests the code host holds for the ticket, which the run's record does not
 */
export function respond(queue: Queue, key: string, { now, foundOnHost = [] }: RespondOptions): Queue {
  const entry = find(queue, key);
  const found = entry?.outcome?.kind === "draft-pr" ? [] : foundOnHost;
  const refusal = respondRefusal(key, entry, found);
  if (refusal !== null) throw new Error(refusal);
  if (entry === undefined || isParked(entry)) throw new Error(`${key}'s workspace is open: it is closed before Respond acts`);
  const recorded = openPulls(entry);
  if (entry.outcome?.kind === "draft-pr") return approve(queue, key, now);
  const conflict = conflictToCarry(entry);
  const queued = { ...queue, entries: [...queue.entries.filter((each) => each.ticket.key !== key), { ...reviewRound(withoutKeys(entry, "findingRounds"), recorded.length > 0 ? recorded : found, now), asked: true, ...(conflict !== null && { conflict }) }] };
  return loggedPersonRound(queued, entry, { by: "respond", now, reason: conflict === null ? null : shortReason(conflict) });
}

/**
 * A person reviewed a finished run's DRAFT pull requests and approved them: the ticket goes back on the queue, at the end, as a REVIEW RUN. It
 * resumes the worker that wrote the code (its `session`), marks the pull requests ready, waits for their checks and review, and fixes what they
 * find. Only its pull requests still open are reviewed. A run with none open, one parked or settled by its tracker, and one whose pull requests
 * are ready already ({@link respond} is theirs) are left alone.
 * @param queue the board's queue
 * @param key the ticket of the run approved
 * @param now the time of the approval
 */
export function approve(queue: Queue, key: string, now: number): Queue {
  const entry = find(queue, key);
  if (entry === undefined || entry.outcome?.kind !== "draft-pr" || !isReviewable(entry)) return queue;
  const queued = { ...queue, entries: [...queue.entries.filter((each) => each.ticket.key !== key), reviewRound(withoutKeys(entry, "findingRounds"), listedOpenPulls(entry), now)] };
  return loggedPersonRound(queued, entry, { by: "approve", now, reason: null });
}

/**
 * The conflict lines a Respond round carries, or null: those the run was handed back for and those of its open pull requests the last watch read as conflicting, each once. A run handed to a person is not woken for a conflict,
 * so the pull request's own record is where Respond finds it. PURE.
 * @param entry the run whose conflict lines are read
 */
function conflictToCarry(entry: Entry): string | null {
  const named = conflictsIn(entry.handedBack ?? "")?.split("\n") ?? [];
  const read = conflictingPulls(entry).map(({ url, base }) => conflictLine(url, base));
  const lines = [...new Set([...named, ...read])];
  return lines.length === 0 ? null : lines.join("\n");
}

/**
 * A person started a queued run anyway, past the overlap it is Blocked on: it starts beside the run that holds a path it shares, as a live
 * run would, and the overlap is recorded as overridden on the run. Refused, naming why, when the run is not queued or nothing overlaps it now; and when
 * it waits on a ticket or its plan, which this does not pass. A refusal says what holds the run, and for a ticket the call that ends the wait ({@link startAnywayRefusal}).
 * @param queue the board's queue
 * @param key the ticket of the queued run
 * @param now the time it is started past the overlap
 */
export function startAnyway(queue: Queue, key: string, now: number): Queue {
  return startAnywayWith(queue, key, { now, canUnlink: true });
}

/**
 * {@link startAnyway}, with a refusal worded for the tracker in use: one that cannot remove a relation is not offered `unlink`.
 * @param queue the board's queue
 * @param key the ticket of the queued run
 * @param options the time it is started, and what the tracker can do
 * @param options.now the time it is started past the overlap
 * @param options.canUnlink whether the tracker can remove a relation
 */
export function startAnywayWith(queue: Queue, key: string, { now, canUnlink }: StartAnywayOptions): Queue {
  const entry = find(queue, key);
  if (entry === undefined || entry.phase !== "queued") throw new Error(`${key} is not queued, so there is no overlap to start past`);
  const held = heldOverlap(entry, queue.entries);
  if (held === null) throw new Error(startAnywayRefusal(entry, queue.entries, { isOverlapped: false, canUnlink }));
  if (!runActions(entry, undefined, queue.entries).includes("start-anyway")) {
    throw new Error(waitsOn(entry, queue.entries).length > 0 ? startAnywayRefusal(entry, queue.entries, { isOverlapped: true, canUnlink }) : `${key} waits on a ticket or its plan, which Start anyway does not pass`);
  }
  return replace(queue, key, (each) => ({ ...each, overlapOverride: { ...held, at: now } }));
}

/**
 * What holds the queued run `entry` on files, as the override records it: the run it overlaps, else the run whose reservation holds it, with no pull request and the first file they share (null when they share a repository, not a
 * file). Null when neither holds it. PURE.
 * @param entry the queued run that is held
 * @param entries the runs of the queue
 */
export function heldOverlap(entry: Entry, entries: readonly Entry[]): Omit<NonNullable<Entry["overlapOverride"]>, "at"> | null {
  const wait = overlapWait(entry, entries);
  if (wait !== null) return { holder: wait.key, pull: wait.pull, path: wait.path };
  const reservation = reservedBy(entry, entries);
  return reservation === null ? null : { holder: reservation.key, pull: null, path: reservation.overlaps[0] ?? null };
}




/**
 * The queue, paused: nothing starts until it is resumed.
 * @param queue the board's queue
 */
export function pauseQueue(queue: Queue): Queue {
  return { ...queue, paused: true };
}

/**
 * The queue, resumed: it starts what its slots allow.
 * @param queue the board's queue
 */
export function resumeQueue(queue: Queue): Queue {
  return { ...queue, paused: false };
}

export function setMax(queue: Queue, max: number): Queue {
  if (!Number.isSafeInteger(max) || max < 1) throw new Error(`max must be a whole number of 1 or more, not ${max}`);
  return { ...queue, max };
}

/**
 * A start that follows a stop for an update, a wait on another ticket or the ticket's CI spend stops the board saying the run was stopped, and no longer holds it.
 * What a start records of the run's plan and machine is read again for this start, so the earlier one's is dropped. The run's CI is counted from its first start: a round after it keeps that time.
 * @param queue the board's queue
 * @param key the ticket of the run that starts
 * @param options the time it starts, and the worker the run starts with when it has one
 * @param options.now the time it starts
 * @param options.worker the worker the run starts with, when it has one
 * @param options.aboveLimit set when the run starts above the limit (HEY-679): an earlier start's mark is dropped either way
 */
export function markStarting(queue: Queue, key: string, { now, worker, aboveLimit }: StartingOptions): Queue {
  const held = find(queue, key)?.ciHold;
  const started = replace(queue, key, ({ sessionWait: _held, fitWait: _unfit, stoppedForUpdate: _stopped, stoppedForBlocker: _behind, stoppedForLogin: _login, ciHold: _ciHeld, ciTold: _ciTold, plannedSteps: _planned, currentStep: _step, approvedPulls: _approved, aboveLimit: _above, ...entry }) =>
    withoutSlotMark({ ...entry, phase: "starting", startedAt: now, ciSince: entry.ciSince ?? now, ...(worker !== undefined && { worker }), ...(aboveLimit && { aboveLimit }) }));
  return held === undefined ? started : logEvent(started, key, { at: now, body: { kind: "round", cause: "ci-budget", reason: shortReason(held.reason) } });
}

/**
 * A queued review round or talk session is held back by the agent of an earlier session in another workspace (`wait` says which), or is not (`wait` undefined);
 * `note`, when given, says what the board closed of that earlier session first. A run that is not queued is left alone. PURE.
 * @param queue the board's queue
 * @param key the ticket of the run
 * @param options the earlier session's workspace, which holds the run, and what the board closed of the earlier session first, when it closed anything
 * @param options.wait the earlier session's workspace, which holds the run, or undefined when none does
 * @param options.note what the board closed of the earlier session first, when it closed anything
 */
export function holdForSession(queue: Queue, key: string, { wait, note }: HoldOptions): Queue {
  return replace(queue, key, (entry) => {
    if (entry.phase !== "queued") return entry;
    const rest = withoutKeys(entry, "sessionWait");
    return { ...rest, ...(wait !== undefined && { sessionWait: wait }), ...(note !== undefined && { sessionNote: note }) };
  });
}

/**
 * The repositories the worker has made worktrees in so far.
 * @param queue the board's queue
 * @param key the ticket of the run
 * @param repos the repositories the worker has made worktrees in
 */
export function recordRepos(queue: Queue, key: string, repos: readonly string[]): Queue {
  return replace(queue, key, (entry) => ({ ...entry, repos }));
}

/**
 * The start is logged here, once its agent is open, at the time it began: a start that is put back on the queue (its plan reached the ticket, or it plans again) or refused never ran. A planning run starts on the
 * choice its plan was asked with, and any other on the entry's own.
 * @param queue the board's queue
 * @param key the ticket of the run
 * @param options the workspace the agent is open in, and the pane the agent is open in
 * @param options.workspace the workspace the agent is open in
 * @param options.pane the pane the agent is open in
 */
export function markRunning(queue: Queue, key: string, { workspace, pane }: RunningPlace): Queue {
  const before = find(queue, key);
  const running = replace(queue, key, (entry) => ({ ...entry, phase: "running", workspace, pane }));
  if (before?.phase !== "starting" || before.startedAt === undefined) return running;
  const { model, effort } = before.plan ?? before;
  return logEvent(running, key, { at: before.startedAt, body: { kind: "started", model, effort, instance: before.worker?.instance ?? null } });
}

/**
 * What herdr says the agent is doing: `working` marks it seen, and any status but the four ordinary ones means it is waiting on a person. `prompt` is the first line of
 * the dialog its pane shows, kept while it waits and dropped when it does not. A change of whether the run waits is the event: the pool observes it on every pass.
 * @param queue the board's queue
 * @param key the ticket of the run
 * @param options the status herdr reports for the agent, the first line of the dialog the pane shows when there is one, and the time of the observation
 * @param options.status the status herdr reports for the agent
 * @param options.held whether the run waits for a person whatever its status, as on a resume menu the board could not answer (HEY-398)
 * @param options.prompt the first line of the dialog the pane shows, when there is one
 * @param options.now the time of the observation
 */
export function observe(queue: Queue, key: string, { status, held = false, prompt, now }: ObservedStatus): Queue {
  const isWaiting = held || !["working", "idle", "done", "unknown"].includes(status);
  const before = find(queue, key);
  const wasWaiting = before?.waiting === true;
  const observed = replace(queue, key, ({ prompt: _earlier, ...entry }) => {
    const seen: Entry = { ...entry, seenWorking: entry.seenWorking === true || status === "working", waiting: isWaiting, ...(isWaiting && prompt !== undefined && { prompt }) };
    return isWaiting || status === "working" ? restartSlotClock(seen) : seen;
  });
  if (before === undefined) return observed;
  if (isWaiting && !wasWaiting) return logEvent(observed, key, { at: now, body: { kind: "needs-you", reason: shortReason(prompt ?? "") ?? status } });
  return !isWaiting && wasWaiting ? logEvent(observed, key, { at: now, body: { kind: "answered", by: "terminal" } }) : observed;
}

/**
 * A parked run's agent is working again, answered in its terminal or woken by its own background work: the run is live once more, its old outcome and tracker state are dropped, and the log says it resumed. A run that is not parked is left alone.
 * @param queue the board's queue
 * @param key the ticket of the run
 * @param now the clock the resume is logged at
 */
export function markResumed(queue: Queue, key: string, now?: number): Queue {
  const entry = find(queue, key);
  if (entry === undefined || !isParked(entry)) return queue;
  const resumed = replace(queue, key, () => withoutSlotMark({ ...entry, phase: "running", outcome: undefined, finishedAt: undefined, trackerState: undefined, pullStates: undefined, outcomeHeads: undefined, outcomeBlocks: undefined, pullHeads: undefined,
    handedBack: undefined, providerWait: undefined, waiting: false, seenWorking: true }));
  return logEvent(resumed, key, { at: now, body: { kind: "resumed" } });
}

/**
 * A parked run's workspace is closed: the run keeps its outcome and holds no workspace, and a talk session it was is over.
 * @param queue the board's queue
 * @param key the ticket of the run
 */
export function unpark(queue: Queue, key: string): Queue {
  return replace(queue, key, (entry) => {
    if (!isParked(entry)) return entry;
    const rest = withoutKeys(entry, "talk", "talkFrom");
    return { ...rest, ...lastTerminalOf(entry), workspace: undefined, pane: undefined };
  });
}


/**
 * The slots live runs hold: one per run that does not only wait ({@link isSlotFree}), and one for a live publish run.
 * @param queue the board's queue
 */
export const slotsHeld = (queue: Queue): number =>
  new Set(queue.entries.filter((entry) => (isLive(entry) && !isSlotFree(entry)) || entry.competing !== undefined).map(runOf)).size + (queue.publish !== undefined && LIVE.has(queue.publish.phase) ? 1 : 0) + (queue.writers ?? []).filter(isWriterLive).length;

/**
 * The places of `queue` free to what a person waits for, a due short run or a talk session: a run that started above the limit (HEY-679) takes none of them, so the place that comes free beside it is theirs. PURE.
 * @param queue the board's queue
 */
export const placesFreeForPerson = (queue: Queue): number => queue.max - slotsHeld(queue) + (queue.entries.some((entry) => entry.aboveLimit === true && isLive(entry)) ? 1 : 0);

/**
 * The run an entry starts in, for counting slots: its batch's, which every ticket in the batch shares, or else its own.
 * @param entry the entry whose run is named
 */
export const runOf = (entry: Entry): string => entry.batch ?? entry.ticket.key;
