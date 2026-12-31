/** Reads the recorded steps of each run again from its current plan, once per board start (HEY-587), without holding the board's thread (HEY-631). */
import { attemptAsync } from "../../lib/attempt.ts";
import { planStepList } from "../plan-claims/plan-step-sections.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { isPlanning, log, messageOf, update } from "../pool/pool-state.ts";
import { readCurrentPlanText } from "../pool-ticket-text/pool-ticket-text.ts";
import type { Entry } from "../queue/queue-entries-and-outcomes.ts";
import { refreshPlannedSteps } from "../queue/steps/queue-run-detail.ts";

/** The pools whose runs' recorded steps have been read again since the board started. */
const stepsRefreshed = new WeakSet<PoolContext>();

/**
 * Once per board start, read the recorded steps of each run again from its current plan (HEY-587): a run records them only as it starts, so one that started on a superseded plan would show its titles until its next round.
 * A planning run is left, as is a run with no plan on disk; an unreadable plan is logged and leaves its run as it is.
 * @param context the pool
 * @returns the reads under way, or null when there is nothing to read
 */
export function refreshRecordedSteps(context: PoolContext): Promise<void> | null {
  if (stepsRefreshed.has(context)) return null;
  stepsRefreshed.add(context);
  const recorded = context.store.get().entries.filter((entry) => entry.plannedSteps !== undefined && !isPlanning(context, entry));
  return recorded.length === 0 ? null : refreshStepsOfEach(context, recorded);
}

/**
 * One run of `recorded` after another, so a stalled disk holds up one file read of the board and not all of them.
 * @param context the pool
 * @param recorded the runs with recorded steps
 */
async function refreshStepsOfEach(context: PoolContext, recorded: readonly Entry[]): Promise<void> {
  for (const entry of recorded) await refreshStepsOf(context, entry);
}

/**
 * The steps of the run `held`, read from its current plan and recorded on the queue of `context`, unless the run has recorded others during the read: those are newer.
 * @param context the pool
 * @param held the run as the queue held it before the read
 */
async function refreshStepsOf(context: PoolContext, held: Entry): Promise<void> {
  const { key } = held.ticket;
  const read = await attemptAsync(() => readCurrentPlanText(context, key));
  if (!read.ok) return log(`${key}: ${messageOf(read.error)}, so the steps it recorded are kept`);
  const text = read.value;
  const current = context.store.get().entries.find((each) => each.ticket.key === key);
  if (text !== null && current?.plannedSteps === held.plannedSteps) update(context, (queue) => refreshPlannedSteps(queue, key, planStepList(text)));
}
