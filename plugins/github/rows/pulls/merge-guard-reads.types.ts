import type { RowsRun } from "../../../../src/plugins/contracts/code-host-rows/record-shapes.types.ts";

/** The arguments of a read about one commit of a repository: the repository, the commit's full id, and the executor that asks. */
export type RepositoryCommitArguments = { repo: string; sha: string; run: RowsRun };

/** The arguments of a compare with `main` for one head commit of a repository. */
export type RepositoryHeadArguments = { repo: string; head: string; run: RowsRun };

/** A check run as the commit's check-runs answer prints it: the fields the guard reads. */
export type RawCheckRun = { id: number; name: string; status: string; conclusion: string | null; completed_at: string | null };

/** A closing issue as the GraphQL answer prints it,, before it is read into a closing issue. */
export type RawClosingIssue = { number: number; title: string; repository?: { nameWithOwner: string }; labels: { nodes: { name: string }[] } };

/** A recent pull request as the GraphQL answer prints it,, before it is read into a recent pull request. */
export type RawClosesPull = { number: number; body: string | null; closingIssuesReferences: { nodes: { number: number }[] } };

/** An open pull request as the `gh pr list` answer prints it for an armed check, before it is read into a branch pull request. */
export type RawOpenPull = { number: number; autoMergeRequest?: unknown; headRefOid: string; reviewDecision: string | null };

/** The commits of a compare read: how far the branch is ahead, and the commits it carries. */
export type BranchComparison = { ahead_by?: number; commits?: { sha: string; commit?: { message?: string } }[] };
