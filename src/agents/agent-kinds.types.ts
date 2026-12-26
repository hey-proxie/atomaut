/** The profile a `codex` argument list is made for: its model and its reasoning effort. */
export type ProfileModel = { model: string; effort: string };

/** The launch a `codex` argument list is made for: the worktree a claimed row runs in, when there is one. */
export type ClaimedLaunch = { claimedWorktree?: string };
