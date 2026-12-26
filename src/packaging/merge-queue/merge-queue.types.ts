/** What the fake code host starts with: the pull requests in the queue, and the comparison of the one branch that is read. */
export type QueueWorldSeed = { prs?: object[]; compare?: { ahead_by?: number; commits?: { sha: string; commit?: { message?: string } }[] } | Error };

/** The title and branch name a queued pull request carries into the fake code host. */
export type PullTitleAndBranch = { title?: string; headRefName: string };
