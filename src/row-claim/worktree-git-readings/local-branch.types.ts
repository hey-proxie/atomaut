/** A local branch as read: absent, free to recreate (with its tip), or held and not free (with the reason). */
export type LocalBranchReading = { exists: false; } | { exists: true; free: true; tip: string; } | { exists: true; free: false; held: boolean; why: string; };

/** Whether a local branch is merged into `origin/main`, or not, and why not. */
export type MergeReading = { merged: true; } | { merged: false; why: string; };

/** Whether a branch is checked out in a worktree, with the path when one is known, and why it cannot be told. */
export type Holding = { held: false; } | { held: true; path?: string; why: string; };

/** The worktree listing of a checkout: its text, or the reason git could not give one. */
export type HolderListing = { listing: string; } | { why: string; };
