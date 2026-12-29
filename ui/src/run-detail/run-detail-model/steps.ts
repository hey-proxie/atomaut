import type { PlannedStep, RunDetailEntry } from "../../api/types.ts";
import type { Progress, StepMark, StepRow } from "./steps.types.ts";

const markOf = (stepNumber: number, { passed, working }: Progress): StepMark => {
  if (stepNumber === working) return "now";
  return stepNumber <= passed ? "done" : "next";
};

/**
 * The rows of "What it will do": each planned step the run kept, finished or not, marked by the step its worker says it is on; none for a run that recorded no steps. PURE.
 * @param entry the run whose steps are drawn
 */
export function stepsOf(entry: RunDetailEntry): StepRow[] {
  const steps: readonly PlannedStep[] = entry.plannedSteps ?? [];
  const progress = progressOf(entry);
  return steps.map(({ n, title }) => ({ n, text: title, mark: markOf(n, progress) }));
}

/**
 * While a run is being worked the step its worker says it is on is the board's spinner and the ones before it are passed. A run that has finished is working on none, so the steps it reached, the one it ended on
 * among them, have the Completed check and the rest the ring. The board has no third mark, so this is the smallest reading and can be overturned without touching anything else.
 * @param entry the run whose progress is read
 */
function progressOf(entry: Pick<RunDetailEntry, "phase" | "currentStep">): Progress {
  const current = entry.currentStep;
  if (current === undefined) return { passed: 0, working: undefined };
  return entry.phase === "finished" ? { passed: current, working: undefined } : { passed: current - 1, working: current };
}
