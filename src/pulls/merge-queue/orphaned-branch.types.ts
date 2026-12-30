/** Appends one line of data to the log file at a path. */
export type LogAppend = (path: string, data: string) => void;

/** The number and head branch of a pull request that is about to merge. */
export type PullToMerge = { number: number; headRefName: string; };

/** The comparison of a branch with `main` as GitHub answers it: how far the branch is ahead, and its commits. */
export type CompareResult = { ahead_by?: number; commits?: { sha: string; commit?: { message?: string; }; }[]; };

/** The commits a branch holds beyond `main` after its pull request merged: their count, and each one's sha and first message line. */
export type OrphanedCommits = { count: number; commits: { sha: string; message: string; }[]; };
