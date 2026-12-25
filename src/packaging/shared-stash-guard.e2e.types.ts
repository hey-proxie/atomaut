/** What one git run left behind: its exit code, and what it wrote to stderr. */
export type GitResult = { code: number; stderr: string };

/** The two worktrees a stash case works in: the main checkout, and the second worktree of the same repository. */
export type StashWorktrees = { main: string; second: string };

/** One refusal case of the guard: the message to fail with, and what it checks of the git result and the worktrees. */
export type RefusalScenario = { refusedMessage: string; check: (result: GitResult, worktrees: StashWorktrees) => void };
