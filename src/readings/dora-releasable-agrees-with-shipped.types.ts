/** A pull request as the releasable check reads it: the files it touches, `null` when unknown, and its body. */
export type PullRequestFacts = { paths: string[] | null; body?: string | null };
