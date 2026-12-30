// @ts-check
/** A ticket the tracker completed while its work was partial: the board puts it back, says so, and records what a person decided instead. */
import { withoutKeys } from "../../../../lib/values/without-keys.ts";
import { pullLabel } from "../../../board-view/pull-label.ts";
import { isCompletedEarly, settledByPulls } from "../../../board-view/pull-requests/pull-settled.ts";
import type { MergedStep } from "../../../board-view/steps/plan-steps.types.ts";
import { afterDeclaredMerge, mergedPartOf } from "../../../board-view/steps/plan-steps/after-merge.ts";
import { stepNamed } from "../../../board-view/steps/plan-steps/declaration.ts";
import { pullsOf } from "../../../board-view/view-types-and-filters.ts";
import type { Entry, Queue } from "../../queue-entries-and-outcomes.ts";
import { replace } from "../../queue-entries-and-outcomes.ts";
import type { MergedWork } from "../queue-next-step.types.ts";

/**
 * The finished runs whose ticket the tracker completed while their work was partial, and which no person is known to have completed: the runs the board asks the tracker to put back, on every sweep
 * until it has, so a refused or unanswered ask is tried again. They are put back before their next step is queued. See {@link isCompletedEarly}. PURE.
 * @param queue the queue whose finished runs are read
 */
export const earlyCompletions = (queue: Queue): Entry[] => queue.entries.filter(isCompletedEarly);

/**
 * The pull requests of `entry` that merged, as the board names them. PURE.
 * @param entry the run
 */
const mergedLabels = (entry: Entry): string[] => pullsOf(entry).map(({ url }) => url).filter((url) => entry.pullStates?.[url] === "merged").map(pullLabel);

/**
 * The comment the board posts on a ticket it puts back after the tracker's integration completed it: the merged pull requests and the step they finished, what the integration did, and what remains of
 * the ticket. It names no closing word beside a key, since the board's own text is held to the rule it enforces. PURE.
 * @param entry the finished run whose ticket is put back
 */
export function earlyCompletionComment(entry: Entry): string {
  const { prs, step, remaining } = mergedWork(entry);
  const finished = step === null ? "" : ` as step ${step.step} of ${step.of}`;
  const declared = entry.partial === undefined ? "" : ` (Partial: ${entry.partial})`;
  const merged = prs.length === 0 ? "A pull request" : prs.join(", ");
  return `${merged} merged${finished} of ${entry.ticket.key}${declared}. The tracker's integration moved the ticket to its completed state; the ticket board moved it back to the state it was in before. Remaining: ${remaining}.`;
}

/**
 * What the board says of the work that merged before the tracker completed the ticket: the pull requests, the plan step they finished when it is known, and what remains. The work is the run's own
 * partial pull requests when they merged: the step is the one the declaration names, or the board counted, and what remains is the steps after it, or the declaration's own words where no step follows.
 * A merged part of a step (HEY-353) finished none, so no step is named and that step and those after it remain.
 * Otherwise it is the last step already merged on the run (`steps`): a later step the integration completed the ticket under, which is still open or has just been queued. PURE.
 * @param entry the finished run
 */
function mergedWork(entry: Entry): MergedWork {
  const { partial, steps = [] } = entry;
  const last = steps.at(-1);
  if (partial !== undefined && settledByPulls(entry) === "completed") return partialMergedWork(entry, partial, steps);
  return { prs: (last?.prs ?? []).map(pullLabel), step: last ?? null, remaining: last === undefined ? "the rest of the plan" : stepsFrom(last.step + 1, last.of) };
}

function partialMergedWork(entry: Entry, partial: string, steps: readonly MergedStep[]): MergedWork {
  const after = afterDeclaredMerge({ partial, part: mergedPartOf(entry) }, steps, entry.planSteps);
  if ("again" in after) return { prs: mergedLabels(entry), step: null, remaining: stepsFrom(after.again.step, after.again.of) };
  const step = "next" in after ? { step: after.next.step - 1, of: after.next.of } : stepNamed(partial);
  return { prs: mergedLabels(entry), step, remaining: "next" in after ? stepsFrom(after.next.step, after.next.of) : partial };
}

/**
 * `steps N to M of M`, `steps N and M of M` or `step N of M`, for the steps from `from` through `of`. PURE.
 * @param from the first step
 * @param of the plan's last step
 */
function stepsFrom(from: number, of: number): string {
  if (from === of) return `step ${of} of ${of}`;
  return `steps ${from}${of - from === 1 ? " and " : " to "}${of} of ${of}`;
}

/**
 * The ticket was put back: the run no longer reads the tracker's Completed, so its next step is queued like that of any partial run, and any earlier failure to put it back is forgotten.
 * @param queue the queue to change
 * @param key the ticket key of the run
 */
export const recordReopened = (queue: Queue, key: string): Queue => replace(queue, key, ({ trackerState: _completed, reopenFailure: _failed, ...entry }) => entry);

/**
 * A person moved the ticket with `set_state` (HEY-206): what the board last read of it is forgotten, so the next refresh reads where it stands. Only on a finished run with work left, a partial one or one whose pull requests have not all
 * merged or closed: for a run whose whole ticket merged, forgetting would let the board complete the ticket again (`completableRuns`) and undo the move. PURE.
 * @param queue the queue to change
 * @param key the ticket key of the run
 */
export const forgetTrackerState = (queue: Queue, key: string): Queue => replace(queue, key, (entry) => {
  if (!hasWorkLeft(entry)) return entry;
  return withoutKeys(entry, "trackerState", "completedBy", "reopenFailure");
});

/** Whether `entry` is a finished run with work left: a partial one, or one whose pull requests have not all merged or closed. PURE. */
const hasWorkLeft = (entry: Entry): boolean => entry.phase === "finished" && (entry.partial !== undefined || settledByPulls(entry) === null);

/**
 * A person completed the ticket: their move wins, the run reads Completed, and the board does not ask the tracker again.
 * @param queue the queue to change
 * @param key the ticket key of the run
 */
export const recordCompletedByPerson = (queue: Queue, key: string): Queue => replace(queue, key, ({ reopenFailure: _failed, ...entry }) => ({ ...entry, completedBy: "person" }));

/**
 * The ticket could not be put back, and why: the card flags the run, and the next sweep tries again.
 * @param queue the queue to change
 * @param key the ticket key of the run
 * @param reason why the ticket could not be put back
 */
export const recordReopenFailure = (queue: Queue, key: string, reason: string): Queue => replace(queue, key, (entry) => ({ ...entry, reopenFailure: reason }));
