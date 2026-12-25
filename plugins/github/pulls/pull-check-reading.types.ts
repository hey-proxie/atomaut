/** A check run or a commit status of a head commit, as GitHub's rollup answers it, with the fields the board reads. */
export type Check = { __typename?: string; name?: string; context?: string; status?: string; conclusion?: string | null; state?: string; startedAt?: string | null;
  completedAt?: string | null; createdAt?: string; detailsUrl?: string | null; isRequired?: boolean };

/** The checks that are not red, split into the ones that passed and the ones that have not. */
export type SettledChecks = { passing: string[]; pending: string[] };

/** A check that failed on the head commit: its name, when it failed, its details address and whether the board counts it. */
export type RedCheck = { name: string; at: number | null; detailsUrl: string | null; counted: boolean };
