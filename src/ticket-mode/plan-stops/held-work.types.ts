/** What one worktree holds that its default branch does not, in words. */
export type HeldWork = Readonly<{ repository: string; holds: string }>;
