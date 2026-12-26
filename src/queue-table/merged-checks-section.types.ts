/** The merge time of a merged pull request, or null when it has not merged or its time could not be read. */
export type MergeStamp = { mergedAt: string | null; };

/** One check run of a merged commit: its name, and its conclusion as GitHub reports it. */
export type CheckRunResult = { name: string; conclusion: string; };

/** A merged commit on main: its PR number (null when nothing merged it), its sha, and its check runs (null when unreadable). */
export type MergedCommit = {
  number: number | null; sha?: string; checks: CheckRunResult[] | null;
};

/** The non-success checks tallied by name, and the PR numbers whose checks could not be read. */
export type NonSuccessTally = { byName: Map<string, (number | null)[]>; unreadable: (number | null)[]; };

/** A check run's conclusion, or null while it is still in flight. */
export type CheckConclusion = { conclusion: string | null; };
