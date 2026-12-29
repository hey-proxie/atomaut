import type { CheckoutDependencies } from "../../ticket-mode/reviewer-gate/review-checkout.types.ts";
import type { removalLine } from "../../ticket-mode/reviewer-gate/reviewer-start-steps.ts";
import type { recordRemoval } from "../../worktree/worktree-removal-log.ts";

/** The git command a review checkout is changed with. */
export type GitCommand = NonNullable<CheckoutDependencies["git"]>;

/** What removing a review checkout needs: its path, its instance and ref, the git and existence checks, and the removal log. */
export type RemoveFacts = {
  path: string; session: string; pr: number; key: string; git: GitCommand;
  exists: NonNullable<CheckoutDependencies["exists"]>; repoRoot: string; record: typeof recordRemoval;
};

/** The inputs of a logged removal: the tree and its instance, the git that removes it, and the log it is written to. */
export type LoggedRemoval = { path: string; session: string; git: GitCommand; repoRoot: string; record: typeof recordRemoval; };

/** The inputs of a `git worktree remove`: the tree, the repository it is a worktree of, and the git and log it runs with. */
export type TreeRemoval = { path: string; repoRoot: string; git: GitCommand; record: typeof recordRemoval; line: ReturnType<typeof removalLine>; };
