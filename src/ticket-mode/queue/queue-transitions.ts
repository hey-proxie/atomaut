import { withoutKeys } from "../../lib/values/without-keys.ts";
import { isParked } from "../board-view/crashed-blockers.ts";
import { listedOpenPulls } from "../board-view/listed-pulls.ts";
import { overlapWait } from "../board-view/overlap-hold.ts";
import { reservedBy } from "../board-view/overlap-reserve.ts";
import { conflictingPulls } from "../board-view/pull-conflict.ts";
import { runActions } from "../board-view/pull-status-and-notes/run-actions.ts";
import { waitsOn } from "../board-view/pull-status-and-notes/status-and-holds.ts";
import { openPulls } from "../board-view/view-types-and-filters.ts";
import { declaredMark, repeatOf, undeclaredMark } from "../wait-on/wait-note.ts";
import { conflictLine, conflictsIn } from "../worker-files/worker-files.ts";
import type { Entry, Queue, WorkingNote } from "./queue-entries-and-outcomes.ts";
import { BACKGROUND_GONE, BACKGROUND_GONE_MS, find, isLive, isReviewable, isWriterLive, LIVE, replace, reviewRound } from "./queue-entries-and-outcomes.ts";
import type { Background } from "./queue-entries-and-outcomes.types.ts";
import { loggedPersonRound } from "./queue-person-round.ts";
import { respondRefusal } from "./queue-respond-refusal.ts";
import type { BatchPlanOptions, BoardRecordsHolder, HoldOptions, ObservedStatus, PlanDoneOptions, RespondOptions, RunningPlace, StartAnywayOptions, StartingOptions, WatchedNow, WatchOptions, WatchTiming, WorkingNoteOptions, WorkingNoteWait } from "./queue-transitions.types.ts";
import { lastTerminalOf } from "./queue-transitions/run-endings.ts";
import { logEvent, shortReason } from "./run-log.ts";
import { isSlotFree, restartSlotClock, withoutSlotMark, withSlotMark } from "./slot-free-wait.ts";
import { startAnywayRefusal } from "./start-anyway-refusal.ts";
export { hasRoundsLeft, MAX_FEEDBACK_ROUNDS } from "./queue-round-cap.ts";
export { checkRound, conflictRound, feedbackRound, keepCheckHeads, recordCheckHeads } from "./queue-transitions/feedback-rounds.ts";
export { markPublishRunning, markPublishStarting, observePublish, publishDone, publishFailed, queuePublish } from "./queue-transitions/publish-runs.ts";
export { completableRuns, recordBlockers, recordHeads, recordPaths, recordPathsFailure, recordProjectRepos, recordPullFiles, recordPullStates, recordRetargets, recordStackBase, recordTrackerStates, recordVerdictNotPosted, unreadBlockerKeys, unreadPaths, unsettledKeys, withoutForgotten } from "./queue-transitions/recorded-reads.ts";
export { finish, park } from "./queue-transitions/run-endings.ts";
export { isPathsUnread } from "./start-reads.ts";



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
 */
export function markStarting(queue: Queue, key: string, { now, worker }: StartingOptions): Queue {
  const held = find(queue, key)?.ciHold;
  const started = replace(queue, key, ({ sessionWait: _held, fitWait: _unfit, stoppedForUpdate: _stopped, stoppedForBlocker: _behind, stoppedForLogin: _login, ciHold: _ciHeld, ciTold: _ciTold, plannedSteps: _planned, currentStep: _step, approvedPulls: _approved, ...entry }) =>
    withoutSlotMark({ ...entry, phase: "starting", startedAt: now, ciSince: entry.ciSince ?? now, ...(worker !== undefined && { worker }) }));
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
 * A running run's worker wrote a `working` outcome at `at`: record its reason, and the job or declared events and the time it gave in `wait`, as the run's latest note, with its agent idle since `now`, and keep
 * the run running. A note no newer than the one recorded changes nothing, so the stall clock is not reset by reading the same file again. A run
 * that is not running is left alone: a `working` outcome never ends, parks or revives one. A declared wait that only repeats the one the worker was just woken from is marked a repeat (see {@link repeatOf}).
 * @param queue the board's queue
 * @param key the ticket of the run
 * @param options the worker's reason for working, when the outcome was written, when the note is read, and what the run waits on
 * @param options.reason the worker's reason for working
 * @param options.at the time the outcome was written
 * @param options.now the time the note is read
 * @param options.wait what the run waits on: the job or events it names, the time it waits until
 */
export function noteWorking(queue: Queue, key: string, { reason, at, now, wait = {} }: WorkingNoteOptions): Queue {
  return replace(queue, key, (entry) => {
    const isNothingNoted = entry.phase !== "running" || (entry.working !== undefined && at <= entry.working.at);
    if (isNothingNoted) return entry;
    return { ...entry, working: workingNoteOf(entry, { reason, at, now, wait }) };
  });
}

function workingNoteOf(entry: Entry, { reason, at, now, wait }: WorkingNoteWait): WorkingNote {
  const { waitingOn, waits, until } = wait;
  return {
    reason, at, idleSince: now,
    ...(waitingOn !== undefined && { waitingOn }), ...(waits !== undefined && { waits }), ...(until !== undefined && { until }),
    ...(entry.working?.resumed === true && { resumed: true }),
    ...(entry.working?.fed !== undefined && { fed: entry.working.fed }),
    ...(entry.working?.stuckTold !== undefined && { stuckTold: entry.working.stuckTold }),
    ...(entry.working?.boxesGiven !== undefined && { boxesGiven: entry.working.boxesGiven }),
    ...repeatOf(entry.working, waits),
  };
}

/**
 * What herdr says a running run with a working note is doing, at `now`. Working clears the idle clock and the stall: its background work woke it.
 * Idle or done starts the clock when it is not running already, and marks the run stalled once it has run for `stallMs`. Any other status, and a
 * run with no note, changes nothing. `background` is what the board reads of the run's background work, which an idle run with no work to wake it
 * reaches within {@link BACKGROUND_GONE_MS} (see {@link backgroundMark}); the default, null, is a run whose transcript and pane cannot be read.
 *
 * A run that waits on background work (live, or a job named in its note) is not on that clock: see {@link undeclaredMark}. A run whose transcript
 * shows its background work `over` is the exception, even with a job named: once {@link BACKGROUND_GONE_MS} has passed it is stalled, not waiting,
 * because work that has ended wakes nobody. A job named with only a pane that counts none keeps waiting until its deadline, since the pane may be blind to an agent.
 * A run whose note declared the events it waits on is judged from `judged`, the latest reading of them, and ignores its pane: see {@link declaredMark}.
 * @param queue the board's queue
 * @param key the ticket of the run
 * @param options what herdr reports, when the reading is taken, and how the run's background work and declared events read
 * @param options.status the status herdr reports for the agent
 * @param options.now the time of the reading
 * @param options.stallMs how long an idle run may run before it is marked stalled
 * @param options.background what the board reads of the run's background work, or null when neither its transcript nor its pane can be read
 * @param options.judged the latest reading of the events the run's note declared, or null
 */
export function watchWorking(queue: Queue, key: string, { status, now, stallMs, background = null, judged }: WatchOptions): Queue {
  return replace(queue, key, (entry) => withSlotMark(watchedEntry(entry, { status, now, stallMs, background, judged }), now));
}

function watchedEntry(entry: Entry, { status, now, stallMs, background, judged }: WatchedNow): Entry {
  const note = entry.working;
  if (note === undefined || entry.phase !== "running") return entry;
  if (status === "working") {
    const awake = withoutKeys(note, "idleSince", "stalled", "stallReason", "noBackgroundSince", "waiting");
    return { ...entry, working: awake };
  }
  if (status !== "idle" && status !== "done") return entry;
  return idleWatchedEntry(entry, note, { now, stallMs, background, judged });
}

function idleWatchedEntry(entry: Entry, note: WorkingNote, { now, stallMs, background, judged }: WatchTiming): Entry {
  const idleSince = note.idleSince ?? now;
  if (note.waits !== undefined) return { ...entry, working: declaredMark({ ...note, idleSince }, now, { stallMs, judged }) };
  const marked = backgroundMark({ ...note, idleSince }, background, now);
  if (background === "over" && marked.stallReason === BACKGROUND_GONE) return { ...entry, working: withoutKeys(marked, "waiting") };
  if (background === "live" || note.waitingOn !== undefined) return { ...entry, working: undeclaredMark(marked, now, stallMs) };
  const plain = withoutKeys(marked, "waiting");
  return { ...entry, working: { ...plain, ...(now - idleSince >= stallMs && { stalled: true }) } };
}

/**
 * The background mark of an idle run's note, at `now`: `live` clears the mark, since work that runs wakes the worker; `none` and `over` start its clock, and once
 * the clock has run for {@link BACKGROUND_GONE_MS} mark the run stalled with {@link BACKGROUND_GONE} and say it has been resumed, at most once; null (neither the
 * transcript nor the pane can be read) changes nothing, so the idle clock alone decides, as it always did. PURE.
 * @param note the idle run's working note
 * @param background what the board reads of the run's background work, or null
 * @param now the time of the reading
 */
function backgroundMark(note: WorkingNote, background: Background, now: number): WorkingNote {
  if (background === null) return note;
  const rest = withoutKeys(note, "noBackgroundSince", "stallReason", "stalled", "resumed");
  if (background === "live") return rest;
  const since = note.noBackgroundSince ?? now;
  if (now - since < BACKGROUND_GONE_MS) return { ...note, noBackgroundSince: since };
  return { ...note, noBackgroundSince: since, stalled: true, stallReason: BACKGROUND_GONE, resumed: true };
}

/**
 * A ticket planned in a batch has its plan, as {@link planDone}, with the repository its planner said its work lands in, and the blockers its
 * planner said to wait on to merge (`waitMerged`, when there are any). Its blockers are read again before it starts, because the board has just
 * written its batch's order to the tracker.
 * @param queue the board's queue
 * @param key the ticket of the planned run
 * @param options the repository the planner said its work lands in, the blockers the planner said to wait on to merge, and the time of the plan
 * @param options.repo the repository the planner said its work lands in, or null
 * @param options.waitMerged the blockers the planner said to wait on to merge
 * @param options.now the time of the plan
 */
export function batchPlanDone(queue: Queue, key: string, { repo, waitMerged = [], now }: BatchPlanOptions): Queue {
  return replace(planDone(queue, key, { now }), key, ({ blockers: _stale, ...entry }) => ({ ...entry, plannedRepo: repo ?? undefined, ...(waitMerged.length > 0 && { waitMerged }) }));
}

/**
 * The ticket has its plan: it goes back on the queue, where it was, to be worked with its own model and effort. A planning run leaves nothing
 * behind but the mark that its plan was decided for the person.
 * The choice it was planned with and what its blockers gave its planner are kept: a plan that goes stale is written again on the same choice, and the findings are not read twice. What their pull requests declared is kept too, so a run does not wait a sweep for it again.
 * A stale plan written again leaves a run that had these before it: the record of the move it made, the plan steps merged and the overlap a person started it past. The fallbacks the board took are kept, so none is taken twice.
 * The plan is attached to the ticket's own page, so that is the link: the tracker contract does not return the attachment's address.
 * @param queue the board's queue
 * @param key the ticket of the planned run
 * @param options how the plan was made, and when
 * @param options.unattended whether the planning run made the plan; false for a plan that reached the ticket some other way
 * @param options.now the time the plan was done
 */
export function planDone(queue: Queue, key: string, { unattended = true, now }: PlanDoneOptions = {}): Queue {
  const planned = replace(queue, key, ({ ticket, repos, model, effort, queuedAt, blockers, plan, learned, blockersDeclared, plannedAgainst, movedFrom, steps, continues, stepBase, overlapOverride, brokenBlockers, fallbacks, refiled, ...rest }) =>
    ({ ticket, repos, model, effort, ...(unattended && { planned: true }), ...(plan && { plannedWith: plan }), ...(learned && { learned }), ...(blockersDeclared && { blockersDeclared }), ...(plannedAgainst && { plannedAgainst }), ...recordsOf(rest),
      ...(movedFrom && { movedFrom }), ...(refiled && { refiled }), ...(steps && { steps }), ...(continues && { continues }), ...(stepBase && { stepBase }), ...(overlapOverride && { overlapOverride }), ...(brokenBlockers && { brokenBlockers }), ...(fallbacks && { fallbacks }), phase: "queued", queuedAt, ...(blockers && { blockers }) }));
  const entry = find(queue, key);
  return entry === undefined ? planned : logEvent(planned, key, { at: now, body: { kind: "planned", link: entry.ticket.url ?? null } });
}

/** What the board recorded on a run that a finished plan carries over: `boardRecords`, and `findingsUnread`, which holds the run as before. */
const recordsOf = ({ boardRecords, findingsUnread }: BoardRecordsHolder): Pick<Entry, "boardRecords" | "findingsUnread"> =>
  ({ ...(boardRecords && { boardRecords }), ...(findingsUnread && { findingsUnread }) });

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
    handedBack: undefined, waiting: false, seenWorking: true }));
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
  new Set(queue.entries.filter((entry) => isLive(entry) && !isSlotFree(entry)).map(runOf)).size + (queue.publish !== undefined && LIVE.has(queue.publish.phase) ? 1 : 0) + (queue.writers ?? []).filter(isWriterLive).length;

/**
 * The run an entry starts in, for counting slots: its batch's, which every ticket in the batch shares, or else its own.
 * @param entry the entry whose run is named
 */
export const runOf = (entry: Entry): string => entry.batch ?? entry.ticket.key;
