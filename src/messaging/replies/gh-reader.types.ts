/** The query for the open issues carrying a label: which repository, which label, whether comments are read, and how many. */
export type LabelledIssuesQuery = { repo: string; label: string; comments?: boolean; limit?: number; };

/** The query for one issue's comments: its repository and its number. */
export type IssueCommentsQuery = { repo: string; number: number; };

/** The query for the merged pull requests updated since a time: its repository, the time in milliseconds, and how many. */
export type MergedPullsQuery = { repo: string; sinceMs: number; limit?: number; };

/** The query for the open pull requests whose checks may be red: its repository and how many. */
export type RedPullsQuery = { repo: string; limit?: number; };
