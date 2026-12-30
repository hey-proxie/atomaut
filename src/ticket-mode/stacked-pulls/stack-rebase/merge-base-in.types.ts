import type { StackBaseRecord } from "../../board-view/view-types-and-filters.ts";
import type { Git } from "../../worktree-ready/index.types.ts";

/** The inputs of a merge of a blocker's branch into a run's branch: the git runner, the run's worktree and branch, and the blocker's branch and the stack's base commit. */
export type MergeBaseInput = { git: Git; worktree: string; own: string; base: Pick<StackBaseRecord, "branch" | "sha"> };

/** The inputs of a merge whose result is known: the git runner, the worktree, and the commit the run's branch was at before it. */
export type PushedResultRequest = Readonly<{ git: Git; worktree: string; own: string; base: Pick<StackBaseRecord, "branch" | "sha">; to: string; before: string }>;

/** The inputs of a push of a run's branch that may be refused: the git runner, the worktree, the run's branch, and the commit to put the branch back on. */
export type PushOrRefusalRequest = Readonly<{ git: Git; worktree: string; own: string; before: string }>;

/** The inputs of a check that a commit is already in a run's branch: the git runner, the worktree, and the commit to look for. */
export type MergedInInput = { git: Git; worktree: string; head: string };
