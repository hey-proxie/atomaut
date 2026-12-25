/** One open pull request's changed file paths, keyed by its repository and number. */
export type PrChangedFiles = { number: number; files: string[]; repoKey?: string; };

/** An open pull request still missing the code owner's review, with the session that opened it. */
export type MissingCodeownerReview = { number: number; repoKey?: string; session: string | null; };

/** A lane's path patterns, and the patterns it gives up (which win over `paths`). */
export type LanePathRule = { paths: string[]; except?: string[]; };

/** The pipeline lane of `docs/lane-ownership.json`: its owner and the paths it owns. */
export type PipelineLane = { owner: string; paths: string[]; except?: string[]; };
