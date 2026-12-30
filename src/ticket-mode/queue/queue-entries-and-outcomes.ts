import { withoutKeys } from "../../lib/values/without-keys.ts";
import type { Blocker, StateMove, Ticket } from "../../plugins/contracts/tracker-records.types.ts";
import { isParked } from "../board-view/crashed-blockers.ts";
import { isBeingPublished } from "../board-view/pull-status-and-notes/publish-state.ts";
import { openPulls } from "../board-view/view-types-and-filters.ts";
import { heldDecisionsOf } from "./held-decisions.ts";
import { withDecisionsRound } from "./queue-decisions-place.ts";
import type { ChildOrder, EnqueueOptions, EntryChange, PlanFirst, RetryOptions } from "./queue-entries-and-outcomes.types.ts";
import type { Entry } from "./queue-entries-and-outcomes/queue-entry.types.ts";
import type { RunChoice } from "./queue-entries-and-outcomes/queue-entry/plan.types.ts";
import type { Phase } from "./queue-entries-and-outcomes/queue-entry/run.types.ts";
import type { Queue } from "./queue-entries-and-outcomes/queue-record.types.ts";
import type { ProposedEdit, PullRequest } from "./queue-entries-and-outcomes/run-outcome.types.ts";
import { retryRefusal } from "./queue-retry-refusal.ts";
import { planReadOf } from "./queue-ticket-text.ts";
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
 * The order to queue a parent's open sub-issues in. PURE.
 *
 * BLOCKING ORDER WHERE THE TRACKER GIVES ONE. `blockers` is the tracker's "blocked by" for each child, as `TicketSource.blockers` reads it, or
 * null for a source that cannot say. A child blocked by a sibling goes after that sibling; a blocker that is not one of the siblings orders
 * nothing here, because the queue holds a run back on it anyway (`board-view.ts`'s `waitsOn`). Among children free to go, identifier order
 * decides, so the same relations always give the same order. Where the tracker gives no order at all, or its relations go round in a cycle,
 * the rest go in identifier order and the note says so, so the person is never told an order is the tracker's when it is not.
 * @param children the parent's open sub-issues, by key
 * @param blockers each child's blockers, or null when the tracker cannot say
 */
export function childOrder(children: readonly string[], blockers: ReadonlyMap<string, readonly Pick<Blocker, "key">[]> | null): ChildOrder {
  const keys = [...new Set(children)].toSorted(byIdentifier);
  if (blockers === null) return { keys, note: "the tracker gives no blocking order, so they are queued in identifier order" };
  const siblings = new Set(keys);
  const waitsFor = new Map(keys.map((key) => [key, new Set((blockers.get(key) ?? []).map(({ key: blocker }) => blocker).filter((b) => siblings.has(b) && b !== key))]));
  return orderFreeFirst(keys, waitsFor);
}

function orderFreeFirst(keys: readonly string[], waitsFor: ReadonlyMap<string, ReadonlySet<string>>): ChildOrder {
  const ordered: string[] = [];
  const left = new Set(keys);
  while (left.size > 0) {
    if (!moveFreeKey(ordered, left, waitsFor)) return cycleOrder(ordered, [...left]);
  }
  return { keys: ordered, note: null };
}

function moveFreeKey(ordered: string[], left: Set<string>, waitsFor: ReadonlyMap<string, ReadonlySet<string>>): boolean {
  const free = waitsFor.entries().find(([key, blockers]) => left.has(key) && [...blockers].every((blocker) => !left.has(blocker)));
  if (free === undefined) return false;
  const [key] = free;
  ordered.push(key);
  left.delete(key);
  return true;
}

function cycleOrder(ordered: readonly string[], rest: readonly string[]): ChildOrder {
  return { keys: [...ordered, ...rest], note: `the blocking relations among ${rest.join(", ")} go round in a cycle, so those are queued in identifier order` };
}

/**
 * Two tracker keys in identifier order: by team, then by number as a number, so `A11-9` comes before `A11-10`. PURE.
 * @param left the first key
 * @param right the second key
 */
export function byIdentifier(left: string, right: string): number {
  const [, teamLeft = left, numberLeft = "0"] = /^(.*)-(\d+)$/.exec(left) ?? [];
  const [, teamRight = right, numberRight = "0"] = /^(.*)-(\d+)$/.exec(right) ?? [];
  return teamLeft.localeCompare(teamRight) || Number(numberLeft) - Number(numberRight) || left.localeCompare(right);
}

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

/**
 * A review run of `entry`'s ticket for `prs`, queued at `now`, resuming its worker. A Slack message already posted for them stays its link, and the
 * run keeps its footprint: its paths and the files of its pull requests, so it still holds them while it is live.
 */
export function reviewRound(entry: Entry, prs: readonly PullRequest[], now: number): Entry {
  const { ticket, repos, model, effort, planned, session, published, overlapOverride } = entry;
  return { ticket, repos, model, effort, ...(planned && { planned }), ...(session && { session }), ...(published && { published }),
    ...(overlapOverride && { overlapOverride }), ...carriedFields(entry), ...planReadOf(entry), review: prs, phase: "queued", queuedAt: now };
}

/**
 * What a talk session with a planner's round keeps of it, so that the session is still that round: `cycleRound`, the wait cycle's run to give back (A11-497), `capRound`, the round cap's, whose decision is read as the session ends, and `plannerRead`, the text its planner read, which its plan is checked against (HEY-253). PURE.
 */
const roundOfItsOwn = ({ cycleRound, capRound, plannerRead }: Entry) => ({ ...(cycleRound && { cycleRound }), ...(capRound && { capRound }), ...(plannerRead && { plannerRead }) });

/**
 * A talk session for `entry`'s finished run, queued at `now`: the same ticket, session, batch and pull requests, so the run ends as the first one did. The run it
 * replaces is kept as `talkFrom`, and goes back on the board if the session cannot start. PURE.
 * The session resumes the run's own settings, which name the version folder it was prepared with: the pin goes with it. The pull requests the finished run listed stay with the session as its `review`, so they stay linked while its agent waits for a person.
 * @param entry the finished run a talk session is for
 * @param now the clock the session is queued at
 */
export function talkRound(entry: Entry, now: number): Entry {
  const before = withoutKeys(entry, "talkFrom");
  const { ticket, repos, model, effort, plan, planned, session, batch, published, overlapOverride, toolRoot, toolVersion, pluginCopy } = entry;
  const pin = { ...(toolRoot !== undefined && { toolRoot }), ...(toolVersion !== undefined && { toolVersion }), ...(pluginCopy !== undefined && { pluginCopy }) };
  const review = entry.review ?? (entry.outcome && "prs" in entry.outcome ? entry.outcome.prs : undefined);
  return { ticket, repos, model, effort, ...(plan && { plan }), ...(planned && { planned }), ...(session && { session }), ...(batch && { batch }),
    ...(review && { review }), ...(published && { published }), ...(overlapOverride && { overlapOverride }), ...carriedFields(entry), ...planReadOf(entry), ...pin,
    ...roundOfItsOwn(entry),
    talk: true, talkFrom: before, phase: "queued", queuedAt: now };
}

/**
 * The fields a review round carries from the run it continues, its `continues` (HEY-225), the ticket text it was briefed with, its paths, pull request files, partial declaration and what its pull requests declared, merged plan steps, the open step it is stacked on (`stepBase`, A11-557), the plan's step count, the After-merge lines listed and posted, the heads its red checks and the merge queue's removals were answered at, when its CI count began and what its next round is told of the ticket's CI spend (A11-261), and the next step a conflict round holds back (A11-286), and the `fallbacks` the board took (A11-490), and the rounds started on each finding (`findingRounds`, HEY-83): only those the run has set. PURE.
 * @param fields the run's fields, as the entry holds them
 */
const carriedFields = (fields: Pick<Entry, "continues" | "findingRounds" | "fallbacks" | "outcomeRun" | "brokenBlockers" | "regionPaths" | "overlapStack" | "pushed" | "conflictRounds" | "conflictBase" | "blockAsked" | "opened" | "autoAnswer" | "capPlans" | "freeRounds" | "standoff" | "plannedWith" | "paths" | "stepPaths" | "plannedRepo" | "projectRepo" | "hasNoProjectRepo" | "pullFiles" | "partial" | "declared" | "partialOverruled" | "steps" | "stepBase" | "planSteps" | "afterMerge" | "afterMergePosted" | "afterMergePassedOver" | "stackBase" | "checkHeads" | "queueHeads" | "briefedAgainst" | "boardRecords" | "ciSince" | "ciTold" | "afterRound">) => ({ ...carriedPlanFields(fields), ...carriedStepFields(fields), ...carriedTailFields(fields) });

/**
 * The first thirteen fields a review round carries: the ticket text it was briefed with, the board's own entries in it, its paths, pull request files, the partial declaration and what its pull requests declared, and the merged plan steps. Only those the run has set. PURE.
 * @param fields the run's fields, as the entry holds them
 */
function carriedPlanFields(fields: Pick<Entry, "briefedAgainst" | "boardRecords" | "paths" | "stepPaths" | "plannedRepo" | "projectRepo" | "hasNoProjectRepo" | "pullFiles" | "partial" | "declared" | "partialOverruled" | "steps" | "stepBase" | "planSteps">) {
  const { briefedAgainst, boardRecords, paths, stepPaths, plannedRepo, projectRepo, hasNoProjectRepo, pullFiles, partial, declared, partialOverruled, steps, stepBase, planSteps } = fields;
  return {
    ...(briefedAgainst && { briefedAgainst }), ...(boardRecords && { boardRecords }), ...(paths && { paths }), ...(stepPaths && { stepPaths }), ...(plannedRepo !== undefined && { plannedRepo }), ...(projectRepo !== undefined && { projectRepo }), ...(hasNoProjectRepo && { hasNoProjectRepo }), ...(pullFiles && { pullFiles }),
    ...(partial !== undefined && { partial }), ...(declared && { declared }), ...(partialOverruled && { partialOverruled }), ...(steps && { steps }), ...(stepBase && { stepBase }), ...(planSteps !== undefined && { planSteps }),
  };
}

/**
 * The next twelve fields a review round carries: the After-merge lines listed and posted, the heads its red checks and the merge queue's removals were answered at, when its CI count began and what its next round is told of the ticket's CI spend (A11-261), the plan it was written with and its round caps. Only those the run has set. PURE.
 * @param fields the run's fields, as the entry holds them
 */
function carriedStepFields(fields: Pick<Entry, "afterMerge" | "afterMergePosted" | "afterMergePassedOver" | "stackBase" | "checkHeads" | "queueHeads" | "ciSince" | "ciTold" | "afterRound" | "standoff" | "plannedWith" | "capPlans" | "freeRounds">) {
  const { afterMerge, afterMergePosted, afterMergePassedOver, stackBase, checkHeads, queueHeads, ciSince, ciTold, afterRound, standoff, plannedWith, capPlans, freeRounds } = fields;
  return {
    ...(afterMerge && { afterMerge }), ...(afterMergePosted && { afterMergePosted }), ...(afterMergePassedOver && { afterMergePassedOver }), ...(stackBase && { stackBase }), ...(checkHeads && { checkHeads }), ...(queueHeads && { queueHeads }),
    ...(ciSince !== undefined && { ciSince }), ...(ciTold && { ciTold }), ...(afterRound && { afterRound }), ...(standoff && { standoff }), ...(plannedWith && { plannedWith }),
    ...(capPlans !== undefined && { capPlans }), ...(freeRounds !== undefined && { freeRounds }),
  };
}

/**
 * The last fields a review round carries: the next step a conflict round holds back (A11-286), its outcome record and the steps it broke on, the region and overlap stacks, the `fallbacks` the board took (A11-490), the rounds started on each finding (`findingRounds`, HEY-83) and its `continues` (HEY-225). Only those the run has set. PURE.
 * @param fields the run's fields, as the entry holds them
 */
function carriedTailFields(fields: Pick<Entry, "continues" | "blockAsked" | "opened" | "outcomeRun" | "brokenBlockers" | "regionPaths" | "overlapStack" | "pushed" | "conflictRounds" | "conflictBase" | "fallbacks" | "findingRounds" | "autoAnswer">) {
  const { autoAnswer, continues, blockAsked, opened, outcomeRun, brokenBlockers, regionPaths, overlapStack, pushed, conflictRounds, conflictBase, fallbacks, findingRounds } = fields;
  return {
    ...(blockAsked && { blockAsked }), ...(opened && { opened }),
    ...(outcomeRun && { outcomeRun }), ...(brokenBlockers && { brokenBlockers }), ...(regionPaths && { regionPaths }), ...(overlapStack && { overlapStack }), ...(pushed && { pushed }), ...(conflictRounds && { conflictRounds }), ...(conflictBase && { conflictBase }),
    ...(fallbacks && { fallbacks }), ...(findingRounds && { findingRounds }), ...(continues && { continues }),
    ...(autoAnswer?.pull && { autoAnswer }),
  };
}

/** The tracker states a finished run can end in, after which its ticket is not read again. */
export const SETTLED = new Set(["completed", "canceled", "duplicate"]);
