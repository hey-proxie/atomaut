/** The verdict of the cross-repo leg check, read through its kind and, when present, its reason and its files. */
export type VerdictKind = { kind: string };

/** The options of a sweep refusal case: whether the check runs of the pull request's head are refused. */
export interface SweepOptions { refuseChecks?: boolean }
