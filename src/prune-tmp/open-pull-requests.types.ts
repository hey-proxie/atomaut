/** The one read of a run's open pull request numbers, answered from memory after the first call. */
export type OpenPullsReader = () => Set<number> | "unknown";

/** One row of the code host's listing, whose number may be missing or of any type. */
export type PullRequestRow = { number?: unknown };
