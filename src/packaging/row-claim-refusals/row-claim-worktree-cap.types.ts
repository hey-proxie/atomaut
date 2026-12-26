/** What the scratch checkout of a claim holds: its live worktree count, the record of claim calls, or the listing `git` gives. */
export type WorktreeScenario = { count?: number; order?: string[]; listing?: WorktreeListing };

/** The text `git worktree list --porcelain` answers with. */
export type WorktreeListing = () => string;
