/** The line that shows the step the chairman is on. */
import type { StepPlace } from "./step-line.types.ts";
import type { Walk } from "./steps.types.ts";

/**
 * Returns the step the chairman is on, or nothing for a brief that is not a procedure; a finished walk shows its last step
 * @param walk the procedure, or null for a brief that is not one
 * @param position the step the chairman is on, counted from 1
 */
export function walkLine(walk: Walk | null, position: number): string[] {
  if (walk === null) return [];
  const total = walk.steps.length;
  const at = Math.min(Math.max(position, 1), total);
  return [stepLine({ position: at, total, text: walk.steps[at - 1].text })];
}

/**
 * Returns the line the chairman reads for the step he is on
 * @param input the step's place and text
 * @param input.position the step's number, counted from 1
 * @param input.total how many steps the procedure has
 * @param input.text what the step asks
 */
export function stepLine({ position, total, text }: StepPlace): string {
  return `Step ${position} of ${total}: ${text}`;
}
