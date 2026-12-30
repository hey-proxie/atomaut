import type { RowsRun } from "../../../../src/plugins/contracts/code-host-rows/record-shapes.types.ts";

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

/** A test's stand-in `gh` runner: it takes an argument list and answers the text a recording gave. */
export type RecordedRun = (arguments_: string[]) => string;

/** A call that is made over a recorded runner, such as one read of the gate. */
export type RecordedCall<T> = (run: RecordedRun) => T;

/** What a recorded call returned, and the argument lists the runner was asked with. */
export type RecordedAnswer<T> = { value: T; asked: string[][] };
