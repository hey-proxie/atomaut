// @ts-check

import { currentStepOf } from "../../board-view/steps/plan-steps.ts";
import type { PlannedStep } from "../../plan-claims/plan-step-sections.types.ts";
import { find, isLive, type Queue, replace } from "../queue-entries-and-outcomes.ts";

/**
 * Record the numbered steps of the plan a run starts with, and the step it begins on: the board's own for a multi-pull-request plan (`currentStepOf`), else none until the worker writes one. A run with no
 * numbered steps keeps none, so the page draws no section for it. PURE.
 * @param queue the queue the run is in
 * @param key the ticket key of the run
 * @param plannedSteps the plan's numbered steps, in order
 */
export function recordPlannedSteps(queue: Queue, key: string, plannedSteps: readonly PlannedStep[]): Queue {
  if (plannedSteps.length === 0) return queue;
  return replace(queue, key, (entry) => {
    const begins = currentStepOf(entry);
    return { ...entry, plannedSteps, ...(begins !== null && { currentStep: begins }) };
  });
}

/**
 * Record the plan step a live run's worker says it is on, as written. The queue is returned as it was when the run already has that step, or is not live. PURE.
 * @param queue the queue the run is in
 * @param key the ticket key of the run
 * @param step the plan step the worker says the run is on
 */
export function recordCurrentStep(queue: Queue, key: string, step: number): Queue {
  const entry = find(queue, key);
  if (entry === undefined || !isLive(entry) || entry.currentStep === step) return queue;
  return replace(queue, key, (live) => ({ ...live, currentStep: step }));
}

/**
 * Replace the steps run `key` recorded at its start with those of its current plan (HEY-587), or remove them when that plan numbers none. The step the run is on is kept. A run with none recorded, and one that already holds
 * these, is left as it is. PURE.
 * @param queue the queue the change is made on
 * @param key the ticket's key
 * @param plannedSteps the current plan's numbered steps, in order
 */
export function refreshPlannedSteps(queue: Queue, key: string, plannedSteps: readonly PlannedStep[]): Queue {
  const entry = find(queue, key);
  if (entry?.plannedSteps === undefined || JSON.stringify(entry.plannedSteps) === JSON.stringify(plannedSteps)) return queue;
  return replace(queue, key, ({ plannedSteps: _superseded, ...kept }) => (plannedSteps.length === 0 ? kept : { ...kept, plannedSteps }));
}
