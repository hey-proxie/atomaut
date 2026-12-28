import type { WorktreeGit } from "./index.types.ts";

/** The git reader, the clock and the window of recent activity; all optional. */
export type RecentActivityOptions = { git?: WorktreeGit; now?: number; windowMs?: number; };
