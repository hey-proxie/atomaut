/** A check run or a commit status of a head commit, with the fields the board reads: GitHub's rollup answer, the fields it gives as `null` left out (`checksFrom`). */
export type Check = { __typename?: string; name?: string; context?: string; status?: string; conclusion?: string; state?: string; startedAt?: string;
  completedAt?: string; createdAt?: string; detailsUrl?: string; isRequired?: boolean };

/** The checks that are not red, split into the ones that passed and the ones that have not. */
export type SettledChecks = { passing: string[]; pending: string[] };

/** A check that failed on the head commit: its name, when it failed, its details address and whether the board counts it. */
export type RedCheck = { name: string; at: number | null; detailsUrl: string | null; counted: boolean };

/** What names the pending checks: the checks the repository's flow requires where GitHub names none, and the names of the checks that are red. */
export type PendingAsked = Readonly<{ flowRequires: readonly string[]; red: ReadonlySet<string> }>;
