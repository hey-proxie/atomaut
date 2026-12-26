/** A pull request as the fake code host holds it: its labels, its comments, and whether its auto-merge is armed. */
export type FakePr = { labels: string[]; comments: string[]; armed: boolean };

/** The repositories' pull requests number 149, as the fake holds them before the command runs and as it holds them after. */
export type Repos = Record<string, { prs: Record<string, FakePr> }>;
