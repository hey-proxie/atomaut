// @ts-check

import type { StepBase } from "../board-view/steps/plan-steps.types.ts";

/** A run's ticket key, and the open pull request of the step before it that the run is stacked on. */
export type StackedOn = Readonly<{ key: string; base: StepBase }>;
