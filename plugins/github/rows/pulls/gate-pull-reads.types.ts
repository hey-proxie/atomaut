import type { RowsRun } from "../../../../src/plugins/contracts/code-host-rows/record-shapes.types.ts";

/** One `gh` read: what it answered, or the first line of why it was refused. Never both, never thrown. */
export type Attempt = { answer: string; refusal?: undefined } | { refusal: string; answer?: undefined };

/** The two facts a `branches/main` answer gives the gate: whether `main` is protected, and its classic required contexts. */
export type ClassicProtection = { protected: unknown; contexts: unknown };

/** A place the required checks may be listed: the REST path to read, how to take the names out, and how to show the answer when it has no names. */
export type RequiredSource = { path: string; names: (parsed: unknown) => unknown; shown?: (parsed: unknown) => unknown };

/** The request that reads the required checks of `main`: the executor, and the repository as `owner/name` or the `{owner}/{repo}` placeholder. */
export type RequiredContextsRequest = { run: RowsRun; repo?: string };

/** The request that reads one required-check source: the executor, the repository, and the list that collects what a source said. */
export type RequiredSourceRequest = { run: RowsRun; repo: string; reports: string[] };

/** `main`'s tip commit and its committer date, as GitHub states them. */
export type MainTip = { sha?: unknown; date?: unknown };

/** The request that lists the pull requests of one head branch. */
export type BranchPullsRequest = { branch: string; limit: number; run: RowsRun };

/** A pull request of a branch, with the number and state `gh pr list --json` gives. */
export type BranchPull = { number: number; state: string };

/** A merged pull request, in the shape `gh pr list --json number,headRefName,mergedAt,title,labels` prints. */
export type MergedPull = { number: number; headRefName: string; mergedAt: string; title: string; labels: { name: string }[] };

/** The arguments of a read about one pull request of the gate: its number, and the executor that asks. */
export type PullNumberArguments = { number: number; run: RowsRun };

/** The arguments of a compare read: the repository, the base and head refs, and the executor that asks. */
export type CompareArguments = { repo: string; base: string; head: string; run: RowsRun };

/** The arguments of a read about one commit of a repository, and the executor that asks. */
export type CommitArguments = { repo: string; commit: string; run: RowsRun };

/** One check run of a commit, with the summary its check gave. */
export type CheckRunSummary = { id: number; name: string; summary: unknown };

/** The request that lists the `merge_group` runs of a repository, and whether each run's conclusion is read. */
export type MergeGroupRunsRequest = { repo: string; withConclusion: boolean; run: RowsRun };

/** A `merge_group` workflow run, with its conclusion when the read asked for it. */
export type MergeGroupRun = { id: number; head_branch: string; conclusion?: string; created_at: string };

/** The request that lists the jobs of one workflow run. */
export type MergeGroupJobsRequest = { repo: string; runId: number; run: RowsRun };

/** The request that reads one Actions job. */
export type ActionsJobRequest = { repo: string; jobId: string; run: RowsRun };

/** The request that lists the open rows of a repository: how many, which JSON fields, and the executor that asks. */
export type OpenRowsRequest = { limit: number; fields: string; run: RowsRun };

/** The request that lists the labels of a repository that start with a prefix. */
export type LabelPrefixRequest = { prefix: string; run: RowsRun };

/** A test's stand-in `gh` runner: it takes an argument list and answers the text a recording gave. */
export type RecordedRun = (arguments_: string[]) => string;

/** A call that is made over a recorded runner, such as one read of the gate. */
export type RecordedCall<T> = (run: RecordedRun) => T;

/** What a recorded call returned, and the argument lists the runner was asked with. */
export type RecordedAnswer<T> = { value: T; asked: string[][] };

/** One rule of a `rules/branches/main` answer, as far as the required checks are read from it. */
export type BranchRuleAnswer = { type?: unknown; parameters?: { required_status_checks?: ({ context?: unknown } | null)[] } };

/** A `branches/main` answer, as far as the classic protection is read from it. */
export type BranchAnswer = { protected?: unknown; protection?: { required_status_checks?: { contexts?: unknown } } };
