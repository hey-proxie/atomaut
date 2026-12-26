/** One row of the reviews that block a pull request: its number and identity, the review state and why, the session it routes to, and what the refusal says about its patch. */
export type ReviewBlockedRow = {
  number: number; code: string; why: string; session: string | null; head: string;
  refusedAt: string | null; patchUnchanged: boolean | null; refusalLifted: boolean;
};

/** The options of a refused read: the `gh api` path that was read, and whether it names a commit, where a 404 means a stale head. */
export type RefusedReadOptions = { path: string; ofASha: boolean; };

/** One check run at a commit, as the REST API gives it, with its summary where the check says what clears it. */
export type CheckRunSummary = { id: number; name: string; summary: unknown };

/** Reads every worktree's stamp, `null` when git refused. */
export type StampRead = () => Map<string, string> | null;

/** The session stamped on a branch's worktree, or `null` when none is. */
export type BranchStampLookup = (branch: string) => string | null;

/** A branch and the session stamped on its worktree. */
export type BranchStamp = { branch: string; session: string };

/** Runs a command with its arguments and returns its output. */
export type SpawnRunner = (command: string, commandArguments: string[]) => string;

/** Whether the host was read this tick, and what the read gave: `stamps` is null when git refused. */
export type StampsAsked = { stamps: Map<string, string> | null };
