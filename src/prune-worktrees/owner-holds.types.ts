import type { worktreeOwner } from "../worktree/worktree-owner-program.ts";
import type { WorktreeGit } from "./index.types.ts";

/** The git reader and the owner reader, both optional. */
export type HeldByOwnerOptions = { git?: WorktreeGit; owner?: typeof worktreeOwner; };

/** A git reader that may be given; when it is not, the tree's own is used. */
export type OptionalGit = { git?: WorktreeGit; };
