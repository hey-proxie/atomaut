/** A row's labels and comment bodies, as a claim reads them: the labels, and the comment bodies oldest first. */
export type ClaimReadInputs = { labels: string[]; comments: string[]; };

/** The branch and worktree a row records, each `null` when none is recorded. */
export type ClaimedObjects = { branch: string | null; worktree: string | null; };

/** What a row's labels say about its claim: whether it is claimed and started, the sessions holding it, and the branch and worktree labelled. */
export type ClaimStatus = { claimed: boolean; started: boolean; sessions: string[]; branch: string | null; worktree: string | null; };

/** What the newest claim-record comment of a row says: its branch and worktree, whether a record was found, the scope it claims, and whether it is a nothing-claim. */
export type ClaimRecord = { branch: string | null; worktree: string | null; recorded: boolean; scope: string | null; nothing?: true; };

/** Where a row's comments are read from: the tracker the row lives in. */
export type ClaimCommentsWhere = { repo?: string; };

/** A failed `gh` call, as far as its standard error says. */
export type GhFailure = { stderr?: unknown; };
