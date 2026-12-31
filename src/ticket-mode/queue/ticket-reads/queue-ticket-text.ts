// @ts-check
/**
 * The three types sit apart from the queue so each of those modules stays within the public API a module may have.
 */

import { withoutKeys } from "../../../lib/values/without-keys.ts";
import { moveKey } from "../../board-view/file-holds/moved-paths.ts";
import type { ReplanMove } from "../../board-view/file-holds/moved-paths.types.ts";
import type { TicketRead } from "../../ticket-source/ticket-read.types.ts";
import type { Entry, Queue } from "../queue-entries-and-outcomes.ts";
import { find, replace } from "../queue-entries-and-outcomes.ts";
import { logEvent } from "../run-log.ts";
import { ticketTextRead } from "./queue-held-text.ts";
import type { DeclaredPull, LearnedPull, PlannedAgainst, Replan, TicketChange, TicketChangeRead } from "./queue-ticket-text.types.ts";

/**
 * Record what each queued run's attached plan says of the text it was planned against, for each run whose plan was read: its stamp, or `null` for a plan with none, which is never read as
 * stale. A stale mark the plan no longer deserves goes with it. A run that has started keeps what it started with.
 * @param queue the queue whose runs are updated
 * @param stamps the stamp each run's plan was read with, by ticket key, or `null` for a plan with none
 */
export function recordPlannedAgainst(queue: Queue, stamps: ReadonlyMap<string, PlannedAgainst | null>): Queue {
  return { ...queue, entries: queue.entries.map((entry) => {
    const found = stamps.get(entry.ticket.key);
    if (found === undefined || entry.phase !== "queued") return entry;
    const rest = withoutKeys(entry, "plannedAgainst");
    return found === null ? rest : { ...rest, plannedAgainst: found };
  }) };
}

/** Record the stamp the board wrote into the plan a planning run left, which the run keeps as it is queued again: it knows the text it was planned against without reading its plan back.
 * @param queue the queue the run is in
 * @param key the ticket key of the run
 * @param stamp the stamp the board wrote into the plan
 */
export function recordStampedPlan(queue: Queue, key: string, stamp: PlannedAgainst): Queue {
  return replace(queue, key, ({ movedFor: _moved, movedTold: _told, ...entry }) => ({ ...entry, plannedAgainst: stamp }));
}

/** Record the text of its ticket each of `keys` was briefed with, and move each run's copy of the ticket to it.
 * @param queue the queue the runs are in
 * @param keys the ticket keys of the runs that were briefed
 * @param read the ticket's text the runs were briefed with
 */
export function recordBriefed(queue: Queue, keys: readonly string[], read: TicketRead): Queue {
  const briefed = { ...queue, entries: queue.entries.map((entry) => (keys.includes(entry.ticket.key) ? { ...entry, briefedAgainst: read } : entry)) };
  let next: Queue = briefed;
  for (const key of keys) next = ticketTextRead(next, key, read);
  return next;
}

/** `queue` with `read` recorded on ticket `key`'s run as the text the agent of its planner's round read. The worker's `briefedAgainst` is not moved: that agent is not the worker. PURE. */
export function recordPlannerRead(queue: Queue, key: string, read: TicketRead): Queue {
  return replace(queue, key, (entry) => ({ ...entry, plannerRead: read }));
}

/** Mark a queued run's plan stale with the change that made it so, or clear the mark with `undefined` once the ticket holds the text it was planned against again.
 * @param queue the queue the run is in
 * @param key the ticket key of the run
 * @param change the change that made the plan stale, or `undefined` to clear the mark
 */
export function markTicketChanged(queue: Queue, key: string, change: TicketChange | undefined): Queue {
  return replace(queue, key, (entry) => {
    if (entry.phase !== "queued") return entry;
    const rest = withoutKeys(entry, "ticketChange");
    return change === undefined ? rest : { ...rest, ticketChange: change };
  });
}

/** A change to a live run's ticket was sent to its worker: it is recorded, and the run is now briefed against the new text, which its copy of the ticket moves to.
 * @param queue the queue the run is in
 * @param key the ticket key of the run
 * @param given the change that was sent to the worker, and the ticket's text the run is now briefed with
 * @param given.change the change that was sent to the worker
 * @param given.read the ticket's text the run is now briefed with
 */
export function recordTicketChange(queue: Queue, key: string, given: TicketChangeRead): Queue {
  return ticketTextRead(recordChangeGiven(queue, key, given), key, given.read);
}

/**
 * {@link recordTicketChange} for a text taken from the run's own copy of the ticket, which is left as it is: it may have moved on while the worker was told (HEY-629). PURE.
 * @param queue the queue the run is in
 * @param key the ticket key of the run
 * @param given the change that was sent to the worker, and the ticket's text the run is now briefed with
 * @param given.change the change that was sent to the worker
 * @param given.read the ticket's text the run is now briefed with
 */
export function recordChangeGiven(queue: Queue, key: string, { change, read }: TicketChangeRead): Queue {
  return replace(queue, key, (entry) => ({ ...entry, ticketChanges: [...(entry.ticketChanges ?? []), change], briefedAgainst: read }));
}

/** Record what a queued run's planner is given from a merged pull request of one of its blockers, by the pull request's address.
 * @param queue the queue the run is in
 * @param key the ticket key of the run
 * @param options the address of the merged pull request, and what the planner is given from it
 * @param options.url the address of the merged pull request
 * @param options.learned what the planner is given from the pull request
 */
export function recordLearned(queue: Queue, key: string, { url, learned }: LearnedPull): Queue {
  return replace(queue, key, (entry) => (entry.phase === "queued" ? { ...entry, learned: { ...entry.learned, [url]: learned }, findingsUnread: without(entry.findingsUnread, url) } : entry));
}

/** `urls` with `url` left out, or undefined when none is left. PURE. */
function without(urls: readonly string[] | undefined, url: string): readonly string[] | undefined {
  const left = (urls ?? []).filter((other) => other !== url);
  return left.length === 0 ? undefined : left;
}

/** Record that the findings of the merged pull request at `url`, of one of a queued run's blockers, could not be learned. The queue is unchanged when the run already says so.
 * @param queue the queue the run is in
 * @param key the ticket key of the run
 * @param url the address of the merged pull request
 */
export function recordFindingsUnread(queue: Queue, key: string, url: string): Queue {
  const isDue = queue.entries.some((entry) => entry.ticket.key === key && entry.phase === "queued" && entry.findingsUnread?.includes(url) !== true);
  return isDue ? replace(queue, key, (entry) => ({ ...entry, findingsUnread: [...(entry.findingsUnread ?? []), url] })) : queue;
}

/** Record what a merged pull request of one of a queued run's blockers declared of its blocker's ticket, by the pull request's address.
 * @param queue the queue the run is in
 * @param key the ticket key of the run
 * @param options the address of the merged pull request, and what the pull request declared of the blocker's ticket
 * @param options.url the address of the merged pull request
 * @param options.declared what the pull request declared of the blocker's ticket
 */
export function recordBlockerDeclared(queue: Queue, key: string, { url, declared }: DeclaredPull): Queue {
  return replace(queue, key, (entry) => (entry.phase === "queued" ? { ...entry, blockersDeclared: { ...entry.blockersDeclared, [url]: declared } } : entry));
}

/** The pull requests a planning brief gave its planner the findings of: the plan is held to naming each.
 * @param queue the queue the run is in
 * @param key the ticket key of the run
 * @param urls the addresses of the pull requests whose findings were given
 */
export function recordFindingsGiven(queue: Queue, key: string, urls: readonly string[]): Queue {
  return replace(queue, key, (entry) => ({ ...entry, findingsGiven: urls }));
}

/**
 * A queued run's plan is written again: it becomes a planning run on `plan`, with its stale plan's paths (and the paths of its steps) and stamp dropped, since the plan they were read from is detached. The mark of what
 * changed stays, so the run says why it plans again.
 * @param queue the queue the run is in
 * @param key the ticket key of the run
 * @param options the choice the run is planned with, the paths of the plan it was planned from, the change that made the plan stale, and the time of the change in the log
 * @param options.plan the choice the run is planned with
 * @param options.previous the paths of the plan it was planned from
 * @param options.change the change that made the plan stale, when there is one
 * @param options.now the time of the change in the log, when given
 * @param options.moved the moved paths the new plan is told of, when a merged pull request moved any
 */
export function replan(queue: Queue, key: string, { plan, previous, change, now, moved = [] }: Replan): Queue {
  const planned = replace(queue, key, ({ paths: _paths, stepPaths: _stepPaths, pathsFailure: _failed, pathsRetryAt: _again, plannedAgainst: stamp, planRead, planned: _planned, ticketChange: _before, ...entry }) =>
    ({ ...entry, plan, previousPlan: previous, ...(change && { ticketChange: change }), ...movedRecords((stamp ?? planRead)?.told ?? [], moved) }));
  return find(queue, key) === undefined ? planned : logEvent(planned, key, { at: now, body: { kind: "requeued", why: "replan" } });
}

/** What a re-plan records of moved paths: the `moved` it is queued with, and every move its plan is told of, those the plan before was `told` of included. PURE. */
function movedRecords(told: readonly string[], moved: readonly ReplanMove[]): Pick<Entry, "movedFor" | "movedTold"> {
  const all = [...new Set([...told, ...moved.map(moveKey)])];
  return { ...(moved.length > 0 && { movedFor: moved }), ...(all.length > 0 && { movedTold: all }) };
}

/** The moved paths a re-plan was queued with (`movedFor`) and told of (`movedTold`), to carry into the planning run that takes its place (HEY-444): only those it has. PURE. */
export function movedRecordsOf({ movedFor, movedTold }: Pick<Entry, "movedFor" | "movedTold">): Pick<Entry, "movedFor" | "movedTold"> {
  return { ...(movedFor !== undefined && { movedFor }), ...(movedTold !== undefined && { movedTold }) };
}

/** What a next step or a round keeps of the stamp (`plannedAgainst`, else the `planRead` kept before): the time its moved paths are looked for from, and those it was told of (HEY-444). Nothing for a run with neither. PURE. */
export function planReadOf({ plannedAgainst, planRead }: Pick<Entry, "plannedAgainst" | "planRead">): Pick<Entry, "planRead"> {
  if (plannedAgainst === undefined) return planRead === undefined ? {} : { planRead };
  const { updatedAt, ticketRead, told } = plannedAgainst;
  return { planRead: { updatedAt, ...(ticketRead !== undefined && { ticketRead }), ...(told !== undefined && { told }) } };
}
