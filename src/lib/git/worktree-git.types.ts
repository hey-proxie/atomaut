/** One worktree as git lists it: its path, its branch (`null` when detached), and whether it is detached. */
export type WorktreeEntry = { path: string, branch: string | null, detached: boolean };

/** Whether a tree is clean, and the untracked paths a removal must clear first. */
export type Cleanliness = { clean: boolean | "unknown"; ignorable: string[]; };

/** Whether a branch or commit is merged into `origin/main`, or could not be asked. */
export type MergeStatus = "merged" | "not-merged" | "unknown";

/** One entry of `git status`: its path, whether git does not track it, and whether it is only an intent to add (`git add -N`). */
export type StatusEntry = { path: string; untracked: boolean; intentToAdd: boolean; };

/** One worktree as git's register holds it: its path, branch, commit, lock, and whether git would prune it. */
export type WorktreeRegistration = { path: string; branch: string | null; head: string; locked: string | null; prunable: boolean; };

/** Runs one git command in a directory, and answers its standard output. */
export type GitRunner = (command: string, arguments_: string[], options: { cwd: string; }) => string;

/** An error that may carry the stderr of the command that failed. */
export type ErrorWithStderr = { stderr?: unknown };

/** An error that may carry the exit status of the command that failed. */
export type ExitStatusCarrier = { status?: number; };

/** Whether the authority ignores one untracked path: yes, no, or not readable. */
export type IgnoreCheck = (path: string) => boolean | "unknown";
