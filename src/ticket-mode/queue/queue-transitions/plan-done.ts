// @ts-check
/** A planned ticket goes back on the queue with its plan. */
import type { Entry, Queue } from "../queue-entries-and-outcomes.ts";
import { find, replace } from "../queue-entries-and-outcomes.ts";
import type { BatchPlanOptions, BoardRecordsHolder, PlanDoneOptions } from "../queue-transitions.types.ts";
import { logEvent } from "../run-log.ts";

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
