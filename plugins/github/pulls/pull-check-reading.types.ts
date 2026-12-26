/** A check run or a commit status of a head commit, as GitHub's rollup answers it, with the fields the board reads. */
// eslint-disable-next-line clean-code/ts-no-null-and-undefined -- GitHub's rollup gives a CheckRun conclusion and startedAt (null until set) but a StatusContext has neither key (pull-snapshot.ts CHECK_FIELDS asks each type its own fields)
export type Check = { __typename?: string; name?: string; context?: string; status?: string; conclusion?: string | null; state?: string; startedAt?: string | null;
  // eslint-disable-next-line clean-code/ts-no-null-and-undefined -- GitHub's rollup gives a CheckRun completedAt and detailsUrl (null until set) but a StatusContext has neither key (pull-snapshot.ts CHECK_FIELDS asks each type its own fields)
  completedAt?: string | null; createdAt?: string; detailsUrl?: string | null; isRequired?: boolean };

/** The checks that are not red, split into the ones that passed and the ones that have not. */
export type SettledChecks = { passing: string[]; pending: string[] };

/** A check that failed on the head commit: its name, when it failed, its details address and whether the board counts it. */
export type RedCheck = { name: string; at: number | null; detailsUrl: string | null; counted: boolean };
