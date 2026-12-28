import type { RowsRun } from "../../../../src/plugins/contracts/code-host-rows/record-shapes.types.ts";

/** The arguments of a read about one workflow of a repository. */
export type RepositoryWorkflowArguments = { repo: string; workflow: string; run: RowsRun };

/** The arguments of a read of a file under a path of a repository, at a branch when one is given. */
export type RepositoryPathArguments = { repo: string; path: string; ref?: string; run: RowsRun };

/** The arguments of a read of the scheduled runs of one workflow: how many to ask for. */
export type WorkflowRunsArguments = { repo: string; workflow: string; perPage: number; run: RowsRun };

/** The arguments of a read of one page of the comments of a row's issue, from a time when one is given. */
export type CommentPageArguments = { repo: string; issue: number; perPage: number; since: string | null; run: RowsRun };

/** A comment as the read of a row's comments prints it: only its body. */
export type CommentBody = { body: string };

/** The arguments of a read of the most recent releases of a repository. */
export type ReleaseWindowArguments = { repo: string; window: number; run: RowsRun };

/** The arguments of a read of one page of the commits under a path of a repository. */
export type PathCommitsPageArguments = { repo: string; path: string; page: number; perPage: number; since: string | null; run: RowsRun };

/** The arguments of a read about one commit of a repository. */
export type RepositorySha = { repo: string; sha: string; run: RowsRun };

/** The arguments of a read of one page of the files of a pull request. */
export type PullFilenamesPageArguments = { repo: string; number: number; perPage: number; run: RowsRun };

/** The arguments of a read about a row, whose number is given as a number or as its text. */
export type NumberedRowArguments = { repo: string; number: number | string; run: RowsRun };

/** A file of a pull request, as its file listing names it. */
export type ChangedFileName = { filename: string };

/** A pull request of a commit, as the commit's listing of pull requests prints it: its number and its head commit. */
export type CommitPullHeadRaw = { number: number; head: { sha: string } };
