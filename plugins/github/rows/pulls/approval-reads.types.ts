/** The pull request whose approvals are read, with the head commit the approvals are measured against. */
export type PullHeadRead = { repo: string; number: number; head: string };

/** A commit as a comparison lists it, by its sha. */
export type CommitSha = { sha: string };

/** One page of a comparison of two commits, projected to its status and commits. */
export type ComparedCommits = { status: string; commits: { sha: string; parents: string[] }[] };
