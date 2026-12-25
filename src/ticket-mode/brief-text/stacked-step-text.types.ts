import type { MergedStep, StepBase } from "../board-view/plan-steps.types.ts";

/** What the brief of a step stacked on the step before it says (A11-557): the steps done, the open pull request it is built on, the command that makes its worktree, and how it opens its pull request on that base. */
export type StackedStepBrief = Readonly<{ steps: readonly MergedStep[]; base: StepBase; worktreeCommand: string; opening: string }>;

/** A rule of the stacked step text: the words it adds for a step of the stack. */
export type StepRule = (brief: StackedStepBrief, step: number) => string;
