/** One primary clone: its detached `HEAD`, its local `main` and its `origin/main`. */
export type MemoryPrimary = { head: string; main: string; tracked: string };

/** The primaries by their folder, and each linked worktree's folder with the primary it is of. */
export type MemoryPrimaries = { primaries: Map<string, MemoryPrimary>; worktrees: Map<string, string> };

/** The answer of one git command in one primary: it may move the primary, and returns what git would print. */
export type PrimaryCommand = (primary: MemoryPrimary) => string;
