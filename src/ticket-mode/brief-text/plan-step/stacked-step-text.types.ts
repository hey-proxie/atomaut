import type { MergedStep, StepBase } from "../../board-view/steps/plan-steps.types.ts";

/** What the brief of a step stacked on the step before it says (A11-557): the steps done, the open pull request it is built on, and the command that makes its worktree. */
export type StackedStepBrief = Readonly<{ steps: readonly MergedStep[]; base: StepBase; worktreeCommand: string }>;

/** A rule of the stacked step text: the words it adds for a step of the stack. */
export type StepRule = (brief: StackedStepBrief, step: number) => string;
