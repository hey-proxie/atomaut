// @ts-check
/** The steps run in order until one fails, each written as done, those an earlier call did passed over. */

import { firstLine } from "../../decisions/decision-route.ts";
import type { Move, Ran,Step } from "../move-route.types.ts";
import { noteDone } from "./move-progress.ts";

/**
 * Run the steps in order until one fails, passing over those an earlier call did.
 *
 * @param move the move under way
 * @param steps the steps from here on
 * @param done the names of those done
 */
export async function runSteps(move: Move, steps: readonly Step[], done: readonly string[] = []): Promise<Ran> {
  const [step, ...rest] = steps;
  if (step === undefined) return { done };
  const failed = move.filed.progress?.done.includes(step.name) === true ? undefined : await runAndNote(move, step);
  return failed === undefined ? runSteps(move, rest, [...done, step.name]) : { done, failed };
}

/**
 * Run one step and write that it is done: undefined when it was, else its name and why not.
 *
 * @param move the move under way
 * @param step what to run
 */
async function runAndNote(move: Move, step: Step): Promise<string | undefined> {
  const failed = await failureOf(step);
  if (failed === undefined) noteDone(move, step);
  return failed;
}

/**
 * Run one step: undefined when it was done, else its name and why not.
 *
 * @param step what to run, with the name it is reported under
 */
async function failureOf(step: Step): Promise<string | undefined> {
  try {
    await step.run();
    return undefined;
  } catch (error) {
    return `${step.name}: ${firstLine(error)}`;
  }
}
