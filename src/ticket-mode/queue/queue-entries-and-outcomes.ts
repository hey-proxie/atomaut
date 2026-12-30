import { withoutKeys } from "../../lib/values/without-keys.ts";
import type { StateMove, Ticket } from "../../plugins/contracts/tracker-records.types.ts";
import { isBeingPublished } from "../board-view/pull-status-and-notes/publish-state.ts";
import { openPulls } from "../board-view/view-types-and-filters.ts";
import { isParked } from "../board-view/waits/crashed-blockers.ts";
import { retryRefusal } from "./person-actions/queue-retry-refusal.ts";
import type { EnqueueOptions, EntryChange, PlanFirst, RetryOptions } from "./queue-entries-and-outcomes.types.ts";
import { carriedFields } from "./queue-entries-and-outcomes/carried-fields.ts";
import type { Entry } from "./queue-entries-and-outcomes/queue-entry.types.ts";
import type { RunChoice } from "./queue-entries-and-outcomes/queue-entry/plan.types.ts";
import type { Phase } from "./queue-entries-and-outcomes/queue-entry/run.types.ts";
import type { Queue } from "./queue-entries-and-outcomes/queue-record.types.ts";
import type { ProposedEdit } from "./queue-entries-and-outcomes/run-outcome.types.ts";
import { heldDecisionsOf } from "./rounds/held-decisions.ts";
import { withDecisionsRound } from "./rounds/queue-decisions-place.ts";
import { logEvent, logOf } from "./run-log.ts";
import type { EventBody, PlanKept, RequeueWhy } from "./run-log.types.ts";
export { declaredRemains } from "../ticket-source/declared-remains.ts";
export type { Entry } from "./queue-entries-and-outcomes/queue-entry.types.ts";
export type { RunChoice } from "./queue-entries-and-outcomes/queue-entry/plan.types.ts";
export type { Continues } from "./queue-entries-and-outcomes/queue-entry/pulls.types.ts";
export type { ResumeNote } from "./queue-entries-and-outcomes/queue-entry/recovery.types.ts";
export type { Phase } from "./queue-entries-and-outcomes/queue-entry/run.types.ts";
export type { PublishRun, Queue, RepositoryHold } from "./queue-entries-and-outcomes/queue-record.types.ts";
export type { Outcome, ProposedEdit, PullRequest, WorkingNote, WorkingOutcome, WrittenOutcome } from "./queue-entries-and-outcomes/run-outcome.types.ts";
export { isWriterLive, MAX_WRITER_RUNS, writerStatus } from "./queue-entries-and-outcomes/writer-run.ts";
export type { WriterForm, WriterMode, WriterPhase, WriterRun, WriterStatus, WriterTicket } from "./queue-entries-and-outcomes/writer-run.types.ts";

/** Moved to `declared-remains.ts` (HEY-154), so the outcome file and ticket references read it without loading the queue; re-exported here, so the queue's importers are unchanged. */


/** The stall reason of a run idle with no background work for {@link BACKGROUND_GONE_MS}: nothing will wake it, so the board prompts it once. */
export const BACKGROUND_GONE = "background work gone";

/** How long a run whose pane shows no background work may sit idle on a `working` note before the board marks it stalled: six 30-second ticks. */
export const BACKGROUND_GONE_MS = 3 * 60_000;

/** What a queued run records of its wait on files, all dropped when the wait ends. */
export const WAIT_FIELDS = ["overlapSince", "reservedSince", "waitedPaths", "waitedUnnamed"] as const;

export const LIVE: ReadonlySet<Phase> = new Set(["starting", "running"]);

export const isLive = (entry: Entry): boolean => LIVE.has(entry.phase);

export const find = (queue: Queue, key: string): Entry | undefined => queue.entries.find((entry) => entry.ticket.key === key);

/** The most tickets one planning run plans. A larger batch is split into runs of this many, in queue order. */
export const PLAN_BATCH_MAX = 8;

/**
 * Add each ticket not already on the queue, after the last entry. A ticket already there is left as it is. Each ticket `planFirst` names is
 * planned, on its model and effort, before it is worked. With `planFirst.batch`, the ones added are batched in runs of up to
 * {@link PLAN_BATCH_MAX}, in queue order, and a run of one is no batch. A parent is refused, whole, before anything is added: see
 * {@link refuseParents}.
 * @param queue the queue the tickets are added to
 * @param tickets the tickets to add, in order
 * @param options the model and effort the tickets are queued on, the clock the tickets are queued at, and which tickets are planned first
 * @param options.choice the model and effort the tickets are queued on
 * @param options.now the clock the tickets are queued at
 * @param options.planFirst which tickets are planned first, or null for none
 */
export function enqueue(queue: Queue, tickets: readonly Ticket[], { choice, now, planFirst }: EnqueueOptions): Queue {
  refuseParents(tickets.filter((ticket) => find(queue, ticket.key) === undefined));
  const fresh = tickets.filter((ticket) => find(queue, ticket.key) === undefined);
  const planned = fresh.filter((ticket) => planFirst?.keys.has(ticket.key)).map((ticket) => ticket.key);
  const batches = planBatches(planned, planFirst ?? null, now);
  const plan = (ticket: Ticket) => (planFirst?.keys.has(ticket.key) ? { plan: planFirst.choice } : {});
  const batch = (ticket: Ticket) => (batches.has(ticket.key) ? { batch: batches.get(ticket.key) } : {});
  const added: Queue = { ...queue, entries: [...queue.entries, ...fresh.map((ticket): Entry => ({ ticket, repos: [], ...choice, ...plan(ticket), ...batch(ticket), ...(!planFirst?.keys.has(ticket.key) && planRemoved(queue, ticket.key)), phase: "queued", queuedAt: now }))] };
  let next: Queue = added;
  for (const ticket of fresh) next = logEvent(next, ticket.key, { at: now, body: { kind: "queued", model: choice.model, effort: choice.effort, planFirst: planFirst?.keys.has(ticket.key) === true } });
  return next;
}

function planBatches(planned: readonly string[], planFirst: PlanFirst | null, now: number): Map<string, string> {
  const batches = new Map<string, string>();
  for (let start = 0; planFirst?.batch === true && start < planned.length; start += PLAN_BATCH_MAX) {
    const run = planned.slice(start, start + PLAN_BATCH_MAX);
    batchRun(batches, run, `b${now}-${start / PLAN_BATCH_MAX}`);
  }
  return batches;
}

/**
 * Names a run of at least two planned keys as one batch: each key of `run` gets `name`.
 * @param batches the batch name of each key, which this adds to
 * @param run the planned keys of one batch
 * @param name the batch name the keys of `run` get
 */
function batchRun(batches: Map<string, string>, run: readonly string[], name: string): void {
  if (run.length > 1) for (const key of run) batches.set(key, name);
}

/**
 * Refuse a PARENT: a ticket the tracker says has open sub-issues. An epic has nothing of its own to build, so a worker given one plans it, runs,
 * and ends in Needs you with nothing done; one was queued, planned and run twice before this rule (A11-76). The board hides a parent's checkbox,
 * but the page is not the only caller of the API, so the queue holds the rule itself. The reason names each parent, how many sub-issues it has
 * open, and what to do instead. A ticket whose sub-issues are all done or canceled has none open and is queued as any other. PURE.
 * @param tickets the tickets about to be queued
 */
export function refuseParents(tickets: readonly Ticket[]): void {
  const parents = tickets.filter((ticket) => (ticket.children?.length ?? 0) > 0);
  if (parents.length === 0) return;
  const named = parents.map(({ key, children = [] }) => `${key} has ${children.length} open sub-issue${children.length === 1 ? "" : "s"} (${children.join(", ")})`);
  throw new Error(`${named.join("; ")}: a parent is not queued, because it has nothing of its own to build. Queue its children instead`);
}

/**
 * The ticket is planned on its own, without the rest of its batch.
 * @param queue the queue holding the ticket
 * @param key the ticket to take out of its batch
 */
export function leaveBatch(queue: Queue, key: string): Queue {
  return replace(queue, key, ({ batch: _left, ...entry }) => entry);
}

export function replace(queue: Queue, key: string, change: EntryChange): Queue {
  return { ...queue, entries: queue.entries.map((entry) => (entry.ticket.key === key ? change(entry) : entry)) };
}

/**
 * Change a queued entry's model or effort. An entry that has started keeps what it started with.
 * @param queue the queue holding the entry
 * @param key the ticket whose entry changes
 * @param choice the model and effort to set, each where given
 */
export function amend(queue: Queue, key: string, choice: Partial<RunChoice>): Queue {
  return replace(queue, key, (entry) => (entry.phase === "queued" ? { ...entry, ...choice } : entry));
}

/**
 * Take a queued entry off. A live or finished one stays: stop the first, and the second is a record. A queued talk session is not a run of its own: taking it off puts back the finished run it replaced, with its outcome and pull requests, and logs nothing: the run was not removed.
 * @param queue the queue holding the entry
 * @param key the ticket whose entry is taken off
 * @param now the clock the removal is logged at
 */
export function remove(queue: Queue, key: string, now?: number): Queue {
  const entry = find(queue, key);
  const removed = { ...queue, entries: queue.entries.flatMap((each): Entry[] => (each.ticket.key === key && each.phase === "queued" ? (each.talkFrom ? [{ ...each.talkFrom }] : []) : [each])) };
  return entry?.phase === "queued" ? logEvent(removed, key, { at: now, body: takenOff(entry) }) : removed;
}

/** The event of taking the queued run `entry` off the queue: a talk session leaves the finished run it replaced on the board, so only any other run is removed from it. PURE. */
const takenOff = (entry: Entry): EventBody => (entry.talkFrom === undefined ? { kind: "removed", ...planKept(entry) } : { kind: "talk-dropped", step: "removed" });

/** What the removed run `entry` keeps of its ticket's plan in the log (HEY-248): its merged steps with `steps`, the open ones left out (their pull requests are not merged), and the plan's size `planSteps`. PURE. */
function planKept(entry: Entry): PlanKept {
  const merged = (entry.steps ?? []).filter(({ open }) => open !== true);
  return { ...(merged.length > 0 && { steps: merged }), ...(entry.planSteps !== undefined && merged.length > 0 && { planSteps: entry.planSteps }) };
}

/** What queueing the ticket `key` again on `queue` takes from its log (HEY-248): the merged steps and plan size of the run a person removed, when that removal is the last time the ticket was queued or taken off. Remove then Queue is how a person gets a held run going, and the new run holds nothing else to know its steps by. PURE. */
function planRemoved(queue: Queue, key: string): Pick<Entry, "steps" | "planSteps"> {
  const last = logOf(queue, key).findLast(({ kind }) => kind === "queued" || kind === "removed");
  return last?.kind === "removed" && last.steps !== undefined ? { steps: last.steps, ...(last.planSteps !== undefined && { planSteps: last.planSteps }) } : {};
}

/**
 * The board moved the ticket out of `move.from` as a run started. The first move is the one kept: a run that starts a ticket already started
 * moves nothing, and so records nothing, and must not replace or clear what a run recorded.
 * @param queue the queue holding the ticket
 * @param key the ticket that started
 * @param move the state the board moved the ticket out of
 */
export function recordMove(queue: Queue, key: string, move: StateMove): Queue {
  return replace(queue, key, (entry) => (entry.movedFrom === undefined ? { ...entry, movedFrom: move } : entry));
}

/**
 * The board has put the ticket back, or left it where a person put it: its record is no longer needed.
 * @param queue the queue holding the ticket
 * @param key the ticket whose record is cleared
 */
export function clearMove(queue: Queue, key: string): Queue {
  return replace(queue, key, ({ movedFrom: _restored, ...entry }) => entry);
}

/**
 * The edit a finished run's worker proposed to its ticket's text, or undefined when it proposed none. PURE.
 * @param entry the entry to read
 */
export const proposedEdit = (entry: Entry): ProposedEdit | undefined => (entry.outcome !== undefined && "edit" in entry.outcome ? entry.outcome.edit : undefined);

/**
 * The run's proposed edit to its ticket's text is dropped: a person applied it, or discarded it. The run's outcome stays as the worker wrote it.
 * A run with no proposal is left as it is.
 * @param queue the queue holding the run
 * @param key the ticket whose proposal is dropped
 */
export function clearEdit(queue: Queue, key: string): Queue {
  return replace(queue, key, (entry) => {
    const { outcome } = entry;
    if (outcome === undefined || !("edit" in outcome) || outcome.edit === undefined) return entry;
    return { ...entry, outcome: withoutKeys(outcome, "edit") };
  });
}

/**
 * Take a finished run off the board: a person has read how it ended and wants it gone. Only the queue's record goes. The ticket, its branch, its
 * worktrees and its pull requests are left as they are, and the ticket can be queued again. A queued run is Remove's and a live one is Stop's, so
 * neither is touched, and nor is a parked one: its workspace is closed first (the pool's `dismiss` does both), so no herdr workspace is left open
 * with no run on the board to close it. A run the publish run under way is posting stays until it has posted. With the run goes its chance of a round for a held decision, so the log says which pull request was still open (HEY-348).
 * @param queue the queue holding the run
 * @param key the ticket to take off the board
 * @param now the clock the removal is logged at
 */
export function dismiss(queue: Queue, key: string, now?: number): Queue {
  const entry = find(queue, key);
  const isUnsettledEntry = entry === undefined || entry.phase !== "finished" || isParked(entry) || isBeingPublished(entry, queue.publish);
  if (isUnsettledEntry) return queue;
  const left = heldDecisionsOf(logOf(queue, key)).open === null || SETTLED.has(entry.trackerState ?? "") ? undefined : openPulls(entry)[0]?.url;
  return logEvent({ ...queue, entries: queue.entries.filter((entry) => entry.ticket.key !== key) }, key, { at: now, body: { kind: "dismissed", ...(left !== undefined && { left }) } });
}

/**
 * Put a finished entry back at the end of the queue, or, when it is a Decisions round, ahead of the queued runs again ({@link withDecisionsRound}). A draft pull request is not retried: it is the result. Nor is a run that concluded with
 * nothing more to do (`checked`), nor a parked run, until its workspace is closed: a second workspace would take the same herdr name.
 * A planner's round for a wait cycle that ended undecided gives back the queued run it replaced: that run, not the round, is what goes on the queue again.
 * @param queue the queue holding the run
 * @param key the ticket whose run is retried
 * @param options the clock the retried run is queued at, and the reason for the requeue
 * @param options.now the clock the retried run is queued at
 * @param options.why the reason for the requeue
 */
export function retry(queue: Queue, key: string, { now, why = "retry" }: RetryOptions): Queue {
  const entry = find(queue, key);
  if (entry === undefined || retryRefusal(entry) !== null) return queue;
  if (entry.cycleRound !== undefined) return logEvent({ ...queue, entries: [...queue.entries.filter((entry) => entry.ticket.key !== key), { ...withoutKeys(entry.cycleRound.before, ...WAIT_FIELDS), queuedAt: now }] }, key, { at: now, body: { kind: "requeued", why } });
  const round = resumedRound(entry);
  const retried = retriedEntry({ entry, round, now, why });
  const entries = retried.decisions === true ? withDecisionsRound(queue.entries, retried) : [...queue.entries.filter((entry) => entry.ticket.key !== key), retried];
  return logEvent({ ...queue, entries }, key, { at: now, body: { kind: "requeued", why } });
}

/**
 * A review run that failed is retried as the same review round, resuming the same worker, so it does not start the ticket over, and a round
 * the board started still counts towards its cap, and its outcome record goes on (A11-430: the resumed transcript holds the earlier rounds, which must not be counted again). Any other
 * run starts a fresh worker, whose session replaces this one. A ticket of a batch is planned again on its own.
 * @param entry the finished entry being retried
 */
function resumedRound(entry: Entry) {
  const { session, published, feedback, asked, decisions, conflict, overlapOverride, rounds, continues, outcomeRun, paths, stepPaths, plannedRepo, projectRepo, hasNoProjectRepo, pullFiles, partial, declared, partialOverruled, steps, stepBase, planSteps, afterMerge, afterMergePosted, afterMergePassedOver, stackBase, checkHeads, queueHeads, briefedAgainst, boardRecords, afterRound, standoff, capPlans, freeRounds, opened, regionPaths, overlapStack, pushed, conflictRounds, conflictBase, findingRounds, autoAnswer } = entry;
  return { ...(session && { session }), ...(published && { published }), ...(feedback !== undefined && { feedback }), ...(asked && { asked }), ...(decisions && { decisions }),
    ...(conflict !== undefined && { conflict }), ...(overlapOverride && { overlapOverride }), ...(rounds !== undefined && { rounds }), ...carriedFields({ continues, outcomeRun, paths, stepPaths, plannedRepo, projectRepo, hasNoProjectRepo, pullFiles, partial, declared, partialOverruled, steps, stepBase, planSteps, afterMerge, afterMergePosted, afterMergePassedOver, stackBase, checkHeads, queueHeads, briefedAgainst, boardRecords, afterRound, standoff, capPlans, freeRounds, opened, regionPaths, overlapStack, pushed, conflictRounds, conflictBase, findingRounds, autoAnswer }) };
}

/**
 * The record of the board's move is carried over too: a retried run finds its ticket already started, and would move nothing to record again. So are the plan
 * steps already merged: a fresh worker for a step that crashed is still on that step (A11-168). And so is its `continues` (HEY-301): one for a pass of a
 * repeating step is still that pass, and one for what remains of a merged partial run (HEY-225) is still told to build only that.
 * @param options the entry being retried, its resumed round, the clock and the reason
 * @param options.entry the finished entry being retried
 * @param options.round the round the resumed worker keeps, as `resumedRound` built it
 * @param options.now the clock the retried run is queued at
 * @param options.why the reason for the requeue
 */
function retriedEntry({ entry, round, now, why }: { entry: Entry; round: ReturnType<typeof resumedRound>; now: number; why: RequeueWhy; }): Entry {
  const { ticket, repos, model, effort, plan, plannedWith, planned, movedFrom, steps, continues, stepBase, brokenBlockers, review, fallbacks, boardRecords } = entry;
  return { ticket, repos, model, effort, ...(plan && { plan }), ...(plannedWith && { plannedWith }), ...(planned && { planned }), ...(movedFrom && { movedFrom }), ...(steps && { steps }), ...(continues && { continues }), ...(boardRecords && { boardRecords }), ...(stepBase && { stepBase: { ...stepBase, started: true } }),
    ...(brokenBlockers && { brokenBlockers }), ...(review && { review, ...round }), ...(plan && keptPlanFields(entry)), ...boardsFallbacks(fallbacks, why), phase: "queued", queuedAt: now };
}

/** What a planning run queued again keeps of an earlier plan, its `previousPlan`, `planRefused` and `planHeld`, so that the plan is not lost until the ticket is planned (HEY-589). PURE. */
const keptPlanFields = ({ previousPlan, planRefused, planHeld }: Entry): Pick<Entry, "previousPlan" | "planRefused" | "planHeld"> =>
  ({ ...(previousPlan && { previousPlan }), ...(planRefused !== undefined && { planRefused }), ...(planHeld && { planHeld }) });

/** The `fallbacks` a requeue for `why` keeps (A11-490): every requeue the board makes keeps them, and a person's Retry starts the ticket with none. PURE. */
const boardsFallbacks = (fallbacks: Entry["fallbacks"], why: RequeueWhy): Pick<Entry, "fallbacks"> => (fallbacks === undefined || why === "retry" ? {} : { fallbacks });

/**
 * A finished run a person can start a review round of: it holds no workspace, the tracker has not settled it, and a pull request is open.
 * @param entry the entry to check
 */
export const isReviewable = (entry: Entry): boolean =>
  entry.phase === "finished" && !isParked(entry) && !SETTLED.has(entry.trackerState ?? "") && openPulls(entry).length > 0;

/** The tracker states a finished run can end in, after which its ticket is not read again. */
export const SETTLED = new Set(["completed", "canceled", "duplicate"]);
