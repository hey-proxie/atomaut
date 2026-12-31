// @ts-check
/**
 * The plan a run starts with: whether one reached its ticket since it was queued, and its numbered steps recorded on the run.
 */

import type { Ticket } from "../../../plugins/contracts/tracker-records.types.ts";
import { hasPlan } from "../../board-view/view-types-and-filters/pick-filters.ts";
import type { PoolContext } from "../../pool/pool-context.types.ts";
import { update } from "../../pool/pool-state.ts";
import { plannedStepsOf } from "../../pool-ticket-text/pool-plan-steps.ts";
import { recordPlannedSteps } from "../../queue/steps/queue-run-detail.ts";

/**
 * Whether the ticket has a plan of its own in the tracker now.
 * @param context the pool
 * @param queued the ticket to check
 */
export async function isPlanReached(context: PoolContext, queued: Ticket): Promise<boolean> {
  const { settings, source } = context;
  const fresh = await source.read(queued.key);
  return fresh !== null && settings.plan !== null && hasPlan(fresh, new RegExp(settings.plan));
}

/**
 * Record the numbered steps of the plan each of `keys` starts with, read from the plan files the run was queued with, before its brief is written (A11-219). A planning run has no plan yet and records none. Rejects when a plan file cannot be read, so the run does not start as if it had no plan.
 * @param context the pool
 * @param keys the ticket keys of the runs starting
 */
export async function recordPlan(context: PoolContext, keys: readonly string[]): Promise<void> {
  for (const key of keys) {
    const steps = await plannedStepsOf(context, key);
    update(context, (queue) => recordPlannedSteps(queue, key, steps));
  }
}
