/** The `cloneOrganisation` setting of the `tickets` block, when the host file names it. */
export type CloneOrganisationLimit = Readonly<{ cloneOrganisation?: boolean }>;

/** The CI budget in minutes, and whether public repositories are held from CI. */
export type CiLimits = Readonly<{ ciBudgetMinutes: number; ciHoldPublic: boolean }>;
