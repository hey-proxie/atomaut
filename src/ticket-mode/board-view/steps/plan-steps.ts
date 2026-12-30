// @ts-check
/** This file stays in `board-view/`, since the page runs only what that folder holds and words its stall reasons from this file. */

import type { ViewEntry } from "../view-types-and-filters.ts";
import type { MergedStep, PlanStep, StepFields } from "./plan-steps.types.ts";
import { finishedStepOf, repeatingStepOf, stepNamed, stepWritten } from "./plan-steps/declaration.ts";

/** A step branch's suffix: `-step-<n>`. */
const STEP_BRANCH_SUFFIX = /-step-\d+$/;

/** Whether `branch` is the branch of a plan step stacked on the step before it ({@link stepBranchOf}). PURE. */
export const isStepBranch = (branch: string): boolean => STEP_BRANCH_SUFFIX.test(branch);

/** The branch step `step` of a ticket works on when it is stacked on the step before it: the ticket's own `branch`, with `-step-<step>` after it. A `branch` that already ends in a step suffix is the ticket's, so it is replaced and never doubled. PURE. */
export const stepBranchOf = (branch: string, step: number): string => `${branch.replace(STEP_BRANCH_SUFFIX, "")}-step-${step}`;

/**
 * The paths the plan's section for the run's current step lists, or null when the run has no current step or that section lists none. PURE.
 * @param run the run whose current step's paths are read
 */
export function currentStepPaths(run: StepFields): readonly string[] | null {
  const step = currentStepOf(run);
  const own = step === null ? undefined : run.stepPaths?.[String(step)];
  return own === undefined || own.length === 0 ? null : own;
}

/**
 * The plan step a run is on (A11-175), or null for a run that is no step of a plan: for a further part of a step (HEY-353) that step, until its `partial` says it finished it; else the step its `partial` names, a repeating one included (a finished run whose partial pull request is open), or the one after it when those words say a step is still to come and the record holds the one named as delivered (HEY-191); else the repeating step of a queued or running pass, whose `continues` names it (HEY-301); else the step after the last
 * merged one (a run queued or running for the next step); else step 1, when the plan's step sections list paths. A run with no current step is a single-step run. PURE.
 * @param run the run whose current step is read
 * @param run.partial the words its worker declared, when it has declared any
 * @param run.continues the pass of a repeating step the board queued it for, when it is one
 * @param run.steps the steps of the plan merged before it
 * @param run.stepPaths the paths of each step section of the plan, by step number
 */
export function currentStepOf({ partial, continues, steps, stepPaths = {} }: StepFields): number | null {
  const unfinished = unfinishedPartOf(partial, continues?.part);
  if (unfinished !== null) return unfinished;
  const named = partial === undefined ? repeatingStepOf(continues?.remains ?? "") : (stepNamed(partial) ?? repeatingStepOf(partial));
  if (named !== null) return isOnStepSaidToCome(partial ?? "", steps ?? []) ? named.step + 1 : named.step;
  if (steps !== undefined && steps.length > 0) return Math.max(...steps.map(({ step }) => step)) + 1;
  return Object.keys(stepPaths).length > 0 ? 1 : null;
}

/** Whether `words` name a step still to come while the record `steps` already holds the one before it as delivered, not only stacked on: the run is then on the step named, which it has not finished (HEY-191). PURE. */
function isOnStepSaidToCome(words: string, steps: readonly MergedStep[]): boolean {
  const [finished, written] = [stepNamed(words), stepWritten(words)];
  return finished?.step !== written?.step && steps.some(({ step, open }) => open !== true && step === finished?.step);
}

/** The step `part` a run is a further part of, while the run's `partial` does not say it, or a later one, is finished and is no pass of a repeating step; else null. PURE. */
function unfinishedPartOf(partial: string | undefined, part: PlanStep | undefined): number | null {
  if (part === undefined) return null;
  const words = partial ?? "";
  return repeatingStepOf(words) === null && (finishedStepOf(words) ?? 0) < part.step ? part.step : null;
}

/** The pull requests that are work of runs before `entry`, so none of its own: those of the plan steps already merged, and those of the earlier runs it continues (the earlier passes of a repeating step, HEY-301). PURE. */
export function earlierPullsOf(entry: Pick<ViewEntry, "steps" | "continues">): Set<string> {
  return new Set([...(entry.steps ?? []).flatMap(({ prs }) => prs), ...(entry.continues?.prs ?? [])]);
}
