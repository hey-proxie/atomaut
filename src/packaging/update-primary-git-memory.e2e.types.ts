/**
 * A primary at `root` with its worktree and a folder in no repository, the `git` of each seam, and the two commits of its origin.
 */
export type PrimaryWorld = { git: (arguments_: string[]) => string; common: (cwd: string) => string; root: string; worktree: string; outside: string; stale: string; newest: string };

/** What a case saw in its world, and what it must have seen there. */
export type CaseOutcome = { seen: unknown; expected: unknown };

/** A git call that may throw, as `statusOf` runs it. */
export type StatusCall = () => unknown;

/** The error a failed git call throws: its exit status, when it has one. */
export type ExitFailure = { status?: number };

/** One case of the contract: it runs in a world and says what it saw there. */
export type CaseRun = (world: PrimaryWorld) => CaseOutcome;
