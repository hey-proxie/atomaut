import type { WorktreeGit } from "./index.types.ts";

/** What a tree held when it was removed: its refs and its diff. */
export type AtRemoval = { refs: string[][], diff: string };

/** The git reader a removal is handed, as the object it is given. */
export type RemovalGitArgument = { git: WorktreeGit };
