/** The parts of a red CI world a test may change: the checks on `main` and on other pull requests, the log, the attempt and the head. */
export type RedWorldOverrides = { main?: unknown[]; others?: unknown[]; log?: string; attempt?: number; sha?: string };
/** A pull request the readers are asked about, by its number. */
export type PullRequestRef = { number: number };
/** A reading that says whether the merge commit the run checked out is superseded. */
export type StaleReading = { stale: boolean };
