/** The part of an error that GitHub's HTTP status is read from. */
export type StatusCarrier = { status?: unknown };

/** The path and optional JSON body of one call to the GitHub API. */
export type GitHubCall = { path: string; body?: unknown };
