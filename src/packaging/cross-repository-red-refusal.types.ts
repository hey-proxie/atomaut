/** The verdict of the cross-repo leg check, read through its kind and, when present, its reason and its files. */
export type VerdictKind = { kind: string };

/** One job name tried as the cross-repo leg: whether the trunk reader takes it, and whether the leg-name rule does. */
export interface LegNameVerdict { name: string; theirs: boolean; ours: boolean }

/** The options of a sweep refusal case: whether the check runs of the pull request's head are refused. */
export interface SweepOptions { refuseChecks?: boolean }
