import { openPulls } from "../board-view/view-types-and-filters.ts";
import { isBeingPublished, isParked } from "../board-view/pull-status-and-notes.ts";
import type { StateMove, Ticket } from "../source.ts";
import { logEvent, logOf, type PlanKept, type RequeueWhy } from "./run-log.ts";
import { retryRefusal } from "./queue-retry-refusal.ts";
import { withDecisionsRound } from "./queue-decisions-place.ts";
import { withoutKeys } from "../../lib/without-keys.ts";
import { LIVE, PLAN_BATCH_MAX, SETTLED, refuseParents } from "./queue-entries-and-outcomes-m1.ts";
import type { PlanFirst, PullRequest, RunChoice } from "./queue-entries-and-outcomes-m1.ts";
import type { Entry, Queue } from "./queue-entries-and-outcomes-m2.ts";
export { proposedEdit } from "./queue-entries-and-outcomes-m2.ts";
export type { Entry, Queue } from "./queue-entries-and-outcomes-m2.ts";
export { BACKGROUND_GONE, BACKGROUND_GONE_MS, LIVE, MAX_WRITER_RUNS, PLAN_BATCH_MAX, SETTLED, byIdentifier, childOrder, refuseParents, writerLive, writerStatus } from "./queue-entries-and-outcomes-m1.ts";
export type { Background, ChildOrder, Continues, Outcome, Phase, PlanFirst, ProposedEdit, PublishRun, PullRequest, RepoHold, ResumeNote, RunChoice, WorkingNote, WorkingOutcome, WriterForm, WriterMode, WriterPhase, WriterRun, WriterStatus, WriterTicket, WrittenOutcome } from "./queue-entries-and-outcomes-m1.ts";

/** Moved to `declared-remains.ts` (HEY-154), so the outcome file and ticket references read it without loading the queue; re-exported here, so the queue's importers are unchanged. */
export { declaredRemains } from "../declared-remains.ts";

export const isLive = (entry: Entry): boolean => LIVE.has(entry.phase);

export const find = (queue: Queue, key: string): Entry | undefined => queue.entries.find((entry) => entry.ticket.key === key);

/**
 * Add each ticket not already on the queue, after the last entry. A ticket already there is left as it is. Each ticket `planFirst` names is
 * planned, on its model and effort, before it is worked. With `planFirst.batch`, the ones added are batched in runs of up to
 * {@link PLAN_BATCH_MAX}, in queue order, and a run of one is no batch. A parent is refused, whole, before anything is added: see
 * {@link refuseParents}.
 */
export function enqueue(queue: Queue, tickets: readonly Ticket[], choice: RunChoice, now: number, planFirst: PlanFirst | null = null): Queue {
  refuseParents(tickets.filter((ticket) => find(queue, ticket.key) === undefined));
  const fresh = tickets.filter((ticket) => find(queue, ticket.key) === undefined);
  const planned = fresh.filter((ticket) => planFirst?.keys.has(ticket.key)).map((ticket) => ticket.key);
  const batches = new Map<string, string>();
  for (let start = 0; planFirst?.batch === true && start < planned.length; start += PLAN_BATCH_MAX) {
    const run = planned.slice(start, start + PLAN_BATCH_MAX);
    if (run.length > 1) run.forEach((key) => batches.set(key, `b${now}-${start / PLAN_BATCH_MAX}`));
  }
  const plan = (ticket: Ticket) => (planFirst?.keys.has(ticket.key) ? { plan: planFirst.choice } : {});
  const batch = (ticket: Ticket) => (batches.has(ticket.key) ? { batch: batches.get(ticket.key) } : {});
  const added: Queue = { ...queue, entries: [...queue.entries, ...fresh.map((ticket): Entry => ({ ticket, repos: [], ...choice, ...plan(ticket), ...batch(ticket), ...(planFirst?.keys.has(ticket.key) ? {} : planRemoved(queue, ticket.key)), phase: "queued", queuedAt: now }))] };
  return fresh.reduce<Queue>((next, ticket) => logEvent(next, ticket.key, now, { kind: "queued", model: choice.model, effort: choice.effort, planFirst: planFirst?.keys.has(ticket.key) === true }), added);
}

/** The ticket is planned on its own, without the rest of its batch. */
export function leaveBatch(queue: Queue, key: string): Queue {
  return replace(queue, key, ({ batch: _left, ...entry }) => entry);
}

export function replace(queue: Queue, key: string, change: (entry: Entry) => Entry): Queue {
  return { ...queue, entries: queue.entries.map((entry) => (entry.ticket.key === key ? change(entry) : entry)) };
}

/** Change a queued entry's model or effort. An entry that has started keeps what it started with. */
export function amend(queue: Queue, key: string, choice: Partial<RunChoice>): Queue {
  return replace(queue, key, (entry) => (entry.phase === "queued" ? { ...entry, ...choice } : entry));
}

/** Take a queued entry off. A live or finished one stays: stop the first, and the second is a record. */
export function remove(queue: Queue, key: string, now?: number): Queue {
  // A queued talk session is not a run of its own: taking it off puts back the finished run it replaced, with its outcome and pull requests, and logs nothing: the run was not removed.
  const entry = find(queue, key);
  const removed = { ...queue, entries: queue.entries.flatMap((each): Entry[] => (each.ticket.key !== key || each.phase !== "queued" ? [each] : each.talkFrom ? [{ ...each.talkFrom }] : [])) };
  return entry?.phase === "queued" && entry.talkFrom === undefined ? logEvent(removed, key, now, { kind: "removed", ...planKept(entry) }) : removed;
}

/** What the removed run `entry` keeps of its ticket's plan in the log (HEY-248): its merged steps with `steps`, the open ones left out (their pull requests are not merged), and the plan's size `planSteps`. PURE. */
function planKept(entry: Entry): PlanKept {
  const merged = (entry.steps ?? []).filter(({ open }) => open !== true);
  return { ...(merged.length > 0 ? { steps: merged } : {}), ...(entry.planSteps !== undefined && merged.length > 0 ? { planSteps: entry.planSteps } : {}) };
}

/** What queueing the ticket `key` again on `queue` takes from its log (HEY-248): the merged steps and plan size of the run a person removed, when that removal is the last time the ticket was queued or taken off. Remove then Queue is how a person gets a held run going, and the new run holds nothing else to know its steps by. PURE. */
function planRemoved(queue: Queue, key: string): Pick<Entry, "steps" | "planSteps"> {
  const last = logOf(queue, key).findLast(({ kind }) => kind === "queued" || kind === "removed");
  return last?.kind === "removed" && last.steps !== undefined ? { steps: last.steps, ...(last.planSteps === undefined ? {} : { planSteps: last.planSteps }) } : {};
}

/**
 * The board moved the ticket out of `move.from` as a run started. The first move is the one kept: a run that starts a ticket already started
 * moves nothing, and so records nothing, and must not replace or clear what a run recorded.
 */
export function recordMove(queue: Queue, key: string, move: StateMove): Queue {
  return replace(queue, key, (entry) => (entry.movedFrom === undefined ? { ...entry, movedFrom: move } : entry));
}

/** The board has put the ticket back, or left it where a person put it: its record is no longer needed. */
export function clearMove(queue: Queue, key: string): Queue {
  return replace(queue, key, ({ movedFrom: _restored, ...entry }) => entry);
}

/**
 * The run's proposed edit to its ticket's text is dropped: a person applied it, or discarded it. The run's outcome stays as the worker wrote it.
 * A run with no proposal is left as it is.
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
 * with no run on the board to close it. A run the publish run under way is posting stays until it has posted.
 */
export function dismiss(queue: Queue, key: string, now?: number): Queue {
  const entry = find(queue, key);
  const isUnsettledEntry = entry === undefined || entry.phase !== "finished" || isParked(entry) || isBeingPublished(entry, queue.publish);
  if (isUnsettledEntry) return queue;
  return logEvent({ ...queue, entries: queue.entries.filter((e) => e.ticket.key !== key) }, key, now, { kind: "dismissed" });
}

/**
 * Put a finished entry back at the end of the queue, or, when it is a Decisions round, ahead of the queued runs again ({@link withDecisionsRound}). A draft pull request is not retried: it is the result. Nor is a run that concluded with
 * nothing more to do (`checked`), nor a parked run, until its workspace is closed: a second workspace would take the same herdr name.
 */
export function retry(queue: Queue, key: string, now: number, why: RequeueWhy = "retry"): Queue {
  const entry = find(queue, key);
  if (entry === undefined || retryRefusal(entry) !== null) return queue;
  // The planner's round for a wait cycle that ended undecided gives back the queued run it replaced (A11-497): that run, not the round, is what goes on the queue again.
  if (entry.cycleRound !== undefined) return logEvent({ ...queue, entries: [...queue.entries.filter((e) => e.ticket.key !== key), { ...withoutKeys(entry.cycleRound.before, "overlapSince", "reservedSince"), queuedAt: now }] }, key, now, { kind: "requeued", why });
  const round = resumedRound(entry);
  const retried = retriedEntry({ entry, round, now, why });
  const entries = retried.decisions === true ? withDecisionsRound(queue.entries, retried) : [...queue.entries.filter((e) => e.ticket.key !== key), retried];
  return logEvent({ ...queue, entries }, key, now, { kind: "requeued", why });
}

/**
 * A review run that failed is retried as the same review round, resuming the same worker, so it does not start the ticket over, and a round
 * the board started still counts towards its cap, and its outcome record goes on (A11-430: the resumed transcript holds the earlier rounds, which must not be counted again). Any other
 * run starts a fresh worker, whose session replaces this one. A ticket of a batch is planned again on its own.
 * @param entry the finished entry being retried
 */
function resumedRound(entry: Entry) {
  const { session, published, feedback, asked, decisions, conflict, overlapOverride, rounds, continues, outcomeRun, paths, stepPaths, plannedRepo, projectRepo, pullFiles, partial, declared, partialOverruled, steps, stepBase, planSteps, afterMerge, afterMergePosted, stackBase, checkHeads, queueHeads, briefedAgainst, afterRound, standoff, capPlans, freeRounds, opened, regionPaths, overlapStack, pushed, conflictRounds, conflictBase, findingRounds } = entry;
  return { ...(session ? { session } : {}), ...(published ? { published } : {}), ...(feedback !== undefined ? { feedback } : {}), ...(asked ? { asked } : {}), ...(decisions ? { decisions } : {}),
    ...(conflict !== undefined ? { conflict } : {}), ...(overlapOverride ? { overlapOverride } : {}), ...(rounds !== undefined ? { rounds } : {}), ...carriedFields({ continues, outcomeRun, paths, stepPaths, plannedRepo, projectRepo, pullFiles, partial, declared, partialOverruled, steps, stepBase, planSteps, afterMerge, afterMergePosted, stackBase, checkHeads, queueHeads, briefedAgainst, afterRound, standoff, capPlans, freeRounds, opened, regionPaths, overlapStack, pushed, conflictRounds, conflictBase, findingRounds }) };
}

/**
 * The record of the board's move is carried over too: a retried run finds its ticket already started, and would move nothing to record again. So are the plan
 * steps already merged: a fresh worker for a step that crashed is still on that step (A11-168).
 * @param options the entry being retried, its resumed round, the clock and the reason
 * @param options.entry the finished entry being retried
 * @param options.round the round the resumed worker keeps, as `resumedRound` built it
 * @param options.now the clock the retried run is queued at
 * @param options.why the reason for the requeue
 */
function retriedEntry({ entry, round, now, why }: { entry: Entry; round: ReturnType<typeof resumedRound>; now: number; why: RequeueWhy; }): Entry {
  const { ticket, repos, model, effort, plan, plannedWith, planned, movedFrom, steps, stepBase, brokenBlockers, review, fallbacks } = entry;
  return { ticket, repos, model, effort, ...(plan ? { plan } : {}), ...(plannedWith ? { plannedWith } : {}), ...(planned ? { planned } : {}), ...(movedFrom ? { movedFrom } : {}), ...(steps ? { steps } : {}), ...(stepBase ? { stepBase: { ...stepBase, started: true } } : {}),
    ...(brokenBlockers ? { brokenBlockers } : {}), ...(review ? { review, ...round } : {}), ...boardsFallbacks(fallbacks, why), phase: "queued", queuedAt: now };
}

/** The `fallbacks` a requeue for `why` keeps (A11-490): every requeue the board makes keeps them, and a person's Retry starts the ticket with none. PURE. */
const boardsFallbacks = (fallbacks: Entry["fallbacks"], why: RequeueWhy): Pick<Entry, "fallbacks"> => (fallbacks !== undefined && why !== "retry" ? { fallbacks } : {});

/** A finished run a person can start a review round of: it holds no workspace, the tracker has not settled it, and a pull request is open. */
export const reviewable = (entry: Entry): boolean =>
  entry.phase === "finished" && !isParked(entry) && !SETTLED.has(entry.trackerState ?? "") && openPulls(entry).length > 0;

/**
 * A review run of `entry`'s ticket for `prs`, queued at `now`, resuming its worker. A Slack message already posted for them stays its link, and the
 * run keeps its footprint: its paths and the files of its pull requests, so it still holds them while it is live.
 */
export function reviewRound(entry: Entry, prs: readonly PullRequest[], now: number): Entry {
  const { ticket, repos, model, effort, planned, session, published, overlapOverride } = entry;
  return { ticket, repos, model, effort, ...(planned ? { planned } : {}), ...(session ? { session } : {}), ...(published ? { published } : {}),
    ...(overlapOverride ? { overlapOverride } : {}), ...carriedFields(entry), review: prs, phase: "queued", queuedAt: now };
}

/**
 * What a talk session with a planner's round keeps of it, so that the session is still that round: `cycleRound`, the wait cycle's run to give back (A11-497), `capRound`, the round cap's, whose decision is read as the session ends, and `plannerRead`, the text its planner read, which its plan is checked against (HEY-253). PURE.
 */
const roundOfItsOwn = ({ cycleRound, capRound, plannerRead }: Entry) => ({ ...(cycleRound ? { cycleRound } : {}), ...(capRound ? { capRound } : {}), ...(plannerRead ? { plannerRead } : {}) });

/**
 * A talk session for `entry`'s finished run, queued at `now`: the same ticket, session, batch and pull requests, so the run ends as the first one did. The run it
 * replaces is kept as `talkFrom`, and goes back on the board if the session cannot start. PURE.
 */
export function talkRound(entry: Entry, now: number): Entry {
  const before = withoutKeys(entry, "talkFrom");
  const { ticket, repos, model, effort, plan, planned, session, batch, published, overlapOverride, toolRoot, toolVersion, pluginCopy } = entry;
  // The session resumes the run's own settings, which name the version folder it was prepared with: the pin goes with it (A11-169).
  const pin = { ...(toolRoot !== undefined ? { toolRoot } : {}), ...(toolVersion !== undefined ? { toolVersion } : {}), ...(pluginCopy !== undefined ? { pluginCopy } : {}) };
  // The pull requests the finished run listed stay with the session as its `review`, so they stay linked while its agent waits for a person.
  const review = entry.review ?? (entry.outcome && "prs" in entry.outcome ? entry.outcome.prs : undefined);
  return { ticket, repos, model, effort, ...(plan ? { plan } : {}), ...(planned ? { planned } : {}), ...(session ? { session } : {}), ...(batch ? { batch } : {}),
    ...(review ? { review } : {}), ...(published ? { published } : {}), ...(overlapOverride ? { overlapOverride } : {}), ...carriedFields(entry), ...pin,
    ...roundOfItsOwn(entry),
    talk: true, talkFrom: before, phase: "queued", queuedAt: now };
}

/**
 * The fields a review round carries from the run it continues, its `continues` (HEY-225), the ticket text it was briefed with, its paths, pull request files, partial declaration and what its pull requests declared, merged plan steps, the open step it is stacked on (`stepBase`, A11-557), the plan's step count, the After-merge lines listed and posted, the heads its red checks and the merge queue's removals were answered at, when its CI count began and what its next round is told of the ticket's CI spend (A11-261), and the next step a conflict round holds back (A11-286), and the `fallbacks` the board took (A11-490), and the rounds started on each finding (`findingRounds`, HEY-83): only those the run has set. PURE.
 * @param fields the run's fields, as the entry holds them
 */
const carriedFields = (fields: Pick<Entry, "continues" | "findingRounds" | "fallbacks" | "outcomeRun" | "brokenBlockers" | "regionPaths" | "overlapStack" | "pushed" | "conflictRounds" | "conflictBase" | "blockAsked" | "opened" | "capPlans" | "freeRounds" | "standoff" | "plannedWith" | "paths" | "stepPaths" | "plannedRepo" | "projectRepo" | "pullFiles" | "partial" | "declared" | "partialOverruled" | "steps" | "stepBase" | "planSteps" | "afterMerge" | "afterMergePosted" | "stackBase" | "checkHeads" | "queueHeads" | "briefedAgainst" | "ciSince" | "ciTold" | "afterRound">) => ({ ...carriedPlanFields(fields), ...carriedStepFields(fields), ...carriedTailFields(fields) });

/**
 * The first twelve fields a review round carries: the ticket text it was briefed with, its paths, pull request files, the partial declaration and what its pull requests declared, and the merged plan steps. Only those the run has set. PURE.
 * @param fields the run's fields, as the entry holds them
 */
function carriedPlanFields(fields: Pick<Entry, "briefedAgainst" | "paths" | "stepPaths" | "plannedRepo" | "projectRepo" | "pullFiles" | "partial" | "declared" | "partialOverruled" | "steps" | "stepBase" | "planSteps">) {
  const { briefedAgainst, paths, stepPaths, plannedRepo, projectRepo, pullFiles, partial, declared, partialOverruled, steps, stepBase, planSteps } = fields;
  return {
    ...(briefedAgainst ? { briefedAgainst } : {}), ...(paths ? { paths } : {}), ...(stepPaths ? { stepPaths } : {}), ...(plannedRepo !== undefined ? { plannedRepo } : {}), ...(projectRepo !== undefined ? { projectRepo } : {}), ...(pullFiles ? { pullFiles } : {}),
    ...(partial !== undefined ? { partial } : {}), ...(declared ? { declared } : {}), ...(partialOverruled ? { partialOverruled } : {}), ...(steps ? { steps } : {}), ...(stepBase ? { stepBase } : {}), ...(planSteps !== undefined ? { planSteps } : {}),
  };
}

/**
 * The next twelve fields a review round carries: the After-merge lines listed and posted, the heads its red checks and the merge queue's removals were answered at, when its CI count began and what its next round is told of the ticket's CI spend (A11-261), the plan it was written with and its round caps. Only those the run has set. PURE.
 * @param fields the run's fields, as the entry holds them
 */
function carriedStepFields(fields: Pick<Entry, "afterMerge" | "afterMergePosted" | "stackBase" | "checkHeads" | "queueHeads" | "ciSince" | "ciTold" | "afterRound" | "standoff" | "plannedWith" | "capPlans" | "freeRounds">) {
  const { afterMerge, afterMergePosted, stackBase, checkHeads, queueHeads, ciSince, ciTold, afterRound, standoff, plannedWith, capPlans, freeRounds } = fields;
  return {
    ...(afterMerge ? { afterMerge } : {}), ...(afterMergePosted ? { afterMergePosted } : {}), ...(stackBase ? { stackBase } : {}), ...(checkHeads ? { checkHeads } : {}), ...(queueHeads ? { queueHeads } : {}),
    ...(ciSince !== undefined ? { ciSince } : {}), ...(ciTold ? { ciTold } : {}), ...(afterRound ? { afterRound } : {}), ...(standoff ? { standoff } : {}), ...(plannedWith ? { plannedWith } : {}),
    ...(capPlans !== undefined ? { capPlans } : {}), ...(freeRounds !== undefined ? { freeRounds } : {}),
  };
}

/**
 * The last fields a review round carries: the next step a conflict round holds back (A11-286), its outcome record and the steps it broke on, the region and overlap stacks, the `fallbacks` the board took (A11-490), the rounds started on each finding (`findingRounds`, HEY-83) and its `continues` (HEY-225). Only those the run has set. PURE.
 * @param fields the run's fields, as the entry holds them
 */
function carriedTailFields(fields: Pick<Entry, "continues" | "blockAsked" | "opened" | "outcomeRun" | "brokenBlockers" | "regionPaths" | "overlapStack" | "pushed" | "conflictRounds" | "conflictBase" | "fallbacks" | "findingRounds">) {
  const { continues, blockAsked, opened, outcomeRun, brokenBlockers, regionPaths, overlapStack, pushed, conflictRounds, conflictBase, fallbacks, findingRounds } = fields;
  return {
    ...(blockAsked ? { blockAsked } : {}), ...(opened ? { opened } : {}),
    ...(outcomeRun ? { outcomeRun } : {}), ...(brokenBlockers ? { brokenBlockers } : {}), ...(regionPaths ? { regionPaths } : {}), ...(overlapStack ? { overlapStack } : {}), ...(pushed ? { pushed } : {}), ...(conflictRounds ? { conflictRounds } : {}), ...(conflictBase ? { conflictBase } : {}),
    ...(fallbacks ? { fallbacks } : {}), ...(findingRounds ? { findingRounds } : {}), ...(continues ? { continues } : {}),
  };
}

