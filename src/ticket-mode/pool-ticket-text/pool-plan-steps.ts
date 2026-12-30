// @ts-check

import { attemptAsync } from "../../lib/attempt.ts";
import { planStepCount } from "../plan-claims/plan-step-count.ts";
import { planStepList } from "../plan-claims/plan-step-sections.ts";
import type { PlannedStep } from "../plan-claims/plan-step-sections.types.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { log, messageOf, update } from "../pool/pool-state.ts";
import { planStepsUnread, recordPlanSteps } from "../queue/steps/queue-next-step.ts";
import type { PlanStepCountRequest } from "./pool-plan-steps.types.ts";
import { currentPlanOf, currentPlanText, planFiles, readPlanFile } from "./pool-ticket-text.ts";

/**
 * Count the numbered steps of the plan of each run whose partial pull request merged without saying `of <M>`, once: the plan files are downloaded as the paths are read, and the
 * highest step number the current plan numbers is recorded, 0 included. A plan the tracker will not give is logged and asked again on the next sweep.
 * @param context the pool's settings, its store and the plan readers
 */
export async function readPlanSteps(context: PoolContext): Promise<void> {
  const { settings, store } = context;
  if (settings.plan === null) return;
  const { plan } = settings;
  for (const { ticket } of planStepsUnread(store.get())) {
    const counted = await attemptAsync(() => recordPlanStepCount({ context, plan, ticket }));
    if (!counted.ok) log(`${ticket.key}: its plan's steps could not be counted: ${messageOf(counted.error)}`);
  }
}

async function recordPlanStepCount({ context, plan, ticket }: PlanStepCountRequest): Promise<void> {
  const current = currentPlanOf(await planFiles(context, ticket), plan);
  const text = current === null ? null : readPlanFile(current);
  const count = text === null ? 0 : planStepCount(text);
  update(context, (queue) => recordPlanSteps(queue, ticket.key, count));
}

/**
 * The numbered steps, with their titles, of the current plan of ticket `key`, or none when this machine names no plan, no plan file is there, or it numbers none. Reads the folder and downloads nothing, as
 * `planStepSection` does: a plan the run was queued with is there. Throws, naming the file, when a plan file cannot be read: that is not a ticket with no plan (see `currentPlanText`).
 * @param context the pool's context, whose settings name the plan files
 * @param key the ticket's key
 */
export function plannedStepsOf(context: PoolContext, key: string): readonly PlannedStep[] {
  const text = currentPlanText(context, key);
  return text === null ? [] : planStepList(text);
}
