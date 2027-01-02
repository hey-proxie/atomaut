/** A finished run put back on the queue: by a person's Retry, or by the board. PURE. */

import { withoutKeys } from "../../../lib/values/without-keys.ts";
import type { Entry, Queue } from "../queue-entries-and-outcomes.ts";
import { find, WAIT_FIELDS } from "../queue-entries-and-outcomes.ts";
import { carriedFields } from "../queue-entries-and-outcomes/carried-fields.ts";
import { withDecisionsRound } from "../rounds/queue-decisions-place.ts";
import { logEvent } from "../run-log.ts";
import type { RequeueWhy } from "../run-log.types.ts";
import type { RetryOptions } from "./queue-retry.types.ts";
import { retryRefusal } from "./queue-retry-refusal.ts";

/**
 * Put a finished entry back at the end of the queue, or, when it is a Decisions round, ahead of the queued runs again ({@link withDecisionsRound}). A draft pull request is not retried: it is the result. Nor is a run that concluded with
 * nothing more to do (`checked`), nor a parked run, until its workspace is closed: a second workspace would take the same herdr name.
 * A planner's round for a wait cycle that ended undecided gives back the queued run it replaced: that run, not the round, is what goes on the queue again.
 * @param queue the queue holding the run
 * @param key the ticket whose run is retried
 * @param options the clock the retried run is queued at, and the reason for the requeue
 * @param options.now the clock the retried run is queued at
 * @param options.why the reason for the requeue
 * @param options.by `board` when the board retries of its own
 */
export function retry(queue: Queue, key: string, { now, why = "retry", by }: RetryOptions): Queue {
  const entry = find(queue, key);
  if (entry === undefined || retryRefusal(entry) !== null) return queue;
  if (entry.cycleRound !== undefined) return logEvent({ ...queue, entries: [...queue.entries.filter((entry) => entry.ticket.key !== key), { ...withoutKeys(entry.cycleRound.before, ...WAIT_FIELDS), queuedAt: now }] }, key, { at: now, body: { kind: "requeued", why, ...(by && { by }) } });
  const round = resumedRound(entry);
  const retried = retriedEntry({ entry, round, now, why });
  const entries = retried.decisions === true ? withDecisionsRound(queue.entries, retried) : [...queue.entries.filter((entry) => entry.ticket.key !== key), retried];
  return logEvent({ ...queue, entries }, key, { at: now, body: { kind: "requeued", why, ...(by && { by }) } });
}

/**
 * A review run that failed is retried as the same review round, resuming the same worker, so it does not start the ticket over, and a round
 * the board started still counts towards its cap, and its outcome record goes on (A11-430: the resumed transcript holds the earlier rounds, which must not be counted again). Any other
 * run starts a fresh worker, whose session replaces this one. A ticket of a batch is planned again on its own.
 * @param entry the finished entry being retried
 */
function resumedRound(entry: Entry) {
  const { session, published, feedback, asked, decisions, conflict, overlapOverride, rounds, continues, outcomeRun, paths, stepPaths, plannedRepo, projectRepo, hasNoProjectRepo, pullFiles, partial, declared, partialOverruled, steps, stepBase, planSteps, afterMerge, afterMergePosted, afterMergePassedOver, stackBase, checkHeads, queueHeads, briefedAgainst, boardRecords, afterRound, standoff, capPlans, freeRounds, opened, regionPaths, overlapStack, pushed, conflictRounds, conflictBase, findingRounds, autoAnswer, roundScope } = entry;
  return { ...(session && { session }), ...(published && { published }), ...(feedback !== undefined && { feedback }), ...(asked && { asked }), ...(decisions && { decisions }), ...(roundScope && { roundScope }),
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
  const { ticket, repos, model, effort, plan, plannedWith, planned, movedFrom, steps, continues, stepBase, brokenBlockers, fallbacks, boardRecords } = entry;
  const review = isStoppedPlanner(entry) ? undefined : entry.review;
  return { ticket, repos, model, effort, ...(plan && { plan }), ...(plannedWith && { plannedWith }), ...(planned && { planned }), ...(movedFrom && { movedFrom }), ...(steps && { steps }), ...(continues && { continues }), ...(boardRecords && { boardRecords }), ...(stepBase && { stepBase: { ...stepBase, started: true } }),
    ...(brokenBlockers && { brokenBlockers }), ...(review && { review, ...round }), ...(plan && keptPlanFields(entry)), ...boardsFallbacks(fallbacks, why), ...keptCompetition(entry, review), phase: "queued", queuedAt: now };
}

/** The `competition` a retried run keeps, so that it still has the winner's patch and never competes again. A retry that starts a new run leaves its cost with the record of the one before (`outcomeRun`); a review round `resumed` keeps it in its own record. PURE. */
const keptCompetition = ({ competition, outcomeRun }: Entry, resumed: Entry["review"]): Pick<Entry, "competition"> =>
  (competition === undefined ? {} : { competition: { ...competition, ...(resumed === undefined && outcomeRun !== undefined && { isCounted: true }) } });

/** Whether an entry with this `plan`, `asked` and `outcome` is a planning run that stopped without being asked for a review round. A planner opens no pull request, so one its record holds was found for its ticket (HEY-627), and its Retry plans. PURE. */
const isStoppedPlanner = ({ plan, asked, outcome }: Entry): boolean => plan !== undefined && asked !== true && (outcome?.kind === "needs-human" || outcome?.kind === "no-outcome");

/** What a planning run queued again keeps of an earlier plan, its `previousPlan`, `planRefused` and `planHeld`, so that the plan is not lost until the ticket is planned (HEY-589). PURE. */
const keptPlanFields = ({ previousPlan, planRefused, planHeld }: Entry): Pick<Entry, "previousPlan" | "planRefused" | "planHeld"> =>
  ({ ...(previousPlan && { previousPlan }), ...(planRefused !== undefined && { planRefused }), ...(planHeld && { planHeld }) });

/** The `fallbacks` a requeue for `why` keeps (A11-490): every requeue the board makes keeps them, and a person's Retry starts the ticket with none. PURE. */
const boardsFallbacks = (fallbacks: Entry["fallbacks"], why: RequeueWhy): Pick<Entry, "fallbacks"> => (fallbacks === undefined || why === "retry" ? {} : { fallbacks });
