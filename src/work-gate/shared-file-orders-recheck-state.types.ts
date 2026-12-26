/** One pull request as the shared-file recheck tests read it back from GitHub: its files, labels, checks and merge state. */
export type PullRequestFixture = { number: number; files: { path: string }[]; changedFiles: number; labels: { name: string }[]; body: string; comments: unknown[]; headRefName: string;
  mergeStateStatus: string; statusCheckRollup: unknown[]; reviewDecision: string | null; isDraft: boolean };
