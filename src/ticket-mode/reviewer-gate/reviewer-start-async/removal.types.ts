import type { recordRemoval } from "../../../worktree/worktree-removal-log.ts";
import type { GitAsync } from "../reviewer-start-async.types.ts";

/** The pull request and session whose checkout is removed, with the key of its private refs. */
export type RemoveCheckoutRequest = { pr: number; session: string; key?: string; };

/** A review tree removal: the tree, the session it belonged to, and what removes it. */
export type TreeRemoval = { pr: number; path: string; session: string; key: string; git: GitAsync; exists: (path: string) => boolean; repoRoot: string; record: typeof recordRemoval; };

/** One `git worktree remove` with its removal line: the tree, its session and the clone it is a worktree of. */
export type LoggedRemoval = { path: string; session: string; git: GitAsync; exists: (path: string) => boolean; repoRoot: string; record: typeof recordRemoval; };

/** The tree removed from its clone, and how git is asked to remove it. */
export type CheckoutRemoval = { path: string; git: GitAsync; exists: (path: string) => boolean; repoRoot: string; };

/** Why a removal failed: the error that was thrown. */
export type RemovalFailure = { cause: unknown; };

/** A tree's folder, and how to tell whether a path exists. */
export type TreeOnDisk = Pick<CheckoutRemoval, "path" | "exists">;
