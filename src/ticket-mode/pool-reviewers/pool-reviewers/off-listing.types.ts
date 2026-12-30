// @ts-check

/** The pull requests listed off the board, and whether any could not be listed. */
export type OffPulls = { listed: Set<string>; unlisted: boolean };
