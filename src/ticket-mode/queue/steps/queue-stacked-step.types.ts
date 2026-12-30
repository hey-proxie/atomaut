import type { MergedStep, StepBase } from "../../board-view/steps/plan-steps.types.ts";
import type { Entry } from "../queue-entries-and-outcomes.ts";

/** A finished run's next step, stacked on the run's open pull request: the run, the step it finished (with `open`), and the base the next step is built on. */
export type StackedStep = Readonly<{ entry: Entry; step: MergedStep; base: StepBase }>;

/** A step of a stacked run that nothing has answered yet: the base it is stacked on, and its head. */
export type UnansweredStep = Readonly<{ base: StepBase; head: string }>;

/** A logged event that names why it was queued again. */
export type EventWhy = { why?: string };

/** A logged event that names the cause of its round. */
export type EventCause = { cause?: string };
