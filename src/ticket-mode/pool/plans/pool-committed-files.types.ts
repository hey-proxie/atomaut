
/** Makes a worktree's commits: it is given the worktree's folder. */
export type WorktreeCommit = (worktree: string) => void;

/** A test body given a temporary folder, which it may use while it runs. */
export type TemporaryBody = (root: string) => Promise<void>;
