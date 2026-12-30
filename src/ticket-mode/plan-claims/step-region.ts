// @ts-check
/**
 * The Region a pull request is checked against (HEY-527), PURE. The reviewer judges a plan step's pull request against that step's section, so the paperwork check and `pr:open` read
 * that step's paths too: a file of another step needs its `Outside-Region:` line.
 */
import { judgedStepOf } from "../brief-text/plan-step/judged-step.ts";
import { regionOfPaths } from "./overlap.ts";
import type { StepPaths, StepRegion } from "./step-region.types.ts";

/**
 * The paths of the step `body` says it is, as a Region, when the plan lists any for it. Else `regionText`, the whole ticket's: for a body with no `Partial:` line, one that names no step or a
 * repeating pass, and a plan whose step lists no paths.
 * @param body the pull request's description
 * @param regionText the text the whole ticket's Region is read from
 * @param stepPaths the paths each step of the plan lists
 */
export function stepRegionOf(body: string, regionText: string, stepPaths: StepPaths = {}): StepRegion {
  const step = judgedStepOf(body, [], "")?.step;
  const paths = step === undefined ? undefined : stepPaths[String(step)];
  return step === undefined || paths === undefined ? { regionText, step: null } : { regionText: regionOfPaths(paths), step };
}

/** How the words name the Region of step `step`. PURE. */
export const stepRegionName = (step: number): string => `step ${step}'s paths in the plan`;
