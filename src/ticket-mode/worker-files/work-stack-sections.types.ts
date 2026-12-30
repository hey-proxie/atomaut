import type { OverlapStackRecord } from "../board-view/file-holds/overlap-stack.types.ts";
import type { StackBase } from "../board-view/pull-status-and-notes/blocker-stacking.types.ts";
import type { StepBase } from "../board-view/steps/plan-steps.types.ts";

/** What a stack's step is written from: its base and the worktree command. */
export type StackStepInput = { base: StepBase | undefined; worktreeCommand: string };

/** What a stack's bases are written from: the bases and the worktree command. */
export type StackBasesInput = { bases: readonly StackBase[]; worktreeCommand: string; overlap?: OverlapStackRecord };

/** What a stack's overlap is written from: the bases, the repository and any overlap. */
export type StackOverlapInput = { bases: readonly StackBase[]; repo: string; overlap?: OverlapStackRecord };

/** What a stack's repository is written from. */
export type StackRepositoryInput = { repo: string; worktreeCommand: string; overlap?: OverlapStackRecord };
