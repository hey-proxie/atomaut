import type { Gh } from "../worktree/worktree-removal.types.ts";

/** Optional: the code host's runner that lists open pull requests. */
export type ListOpenPullsOptions = { gh?: Gh; };
