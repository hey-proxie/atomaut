import type { StepBase } from "../board-view/plan-steps.types.ts";
import type { StackBase } from "../board-view/pull-status-and-notes.ts";
import type { OverlapStackRecord } from "../board-view/overlap-stack.types.ts";

/** What a stack's step is written from: its base, the worktree command and the opening. */
export type StackStepInput = { base: StepBase | undefined; worktreeCommand: string; opening: string };

/** What a stack's bases are written from: the bases and the worktree command. */
export type StackBasesInput = { bases: readonly StackBase[]; worktreeCommand: string; opening: string; overlap?: OverlapStackRecord };

/** What a stack's overlap is written from: the bases, the repository and any overlap. */
export type StackOverlapInput = { bases: readonly StackBase[]; repo: string; overlap?: OverlapStackRecord };

/** What a stack's repository is written from. */
export type StackRepositoryInput = { repo: string; worktreeCommand: string; opening: string; overlap?: OverlapStackRecord };
