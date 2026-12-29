/** Types of code-host-rows-queue. */

import type { Pool } from "../../gh/api-pool.types.ts";
import type { CheckAnnotation, ListedRun, MainPullRollup, WorkflowRun } from "./code-host-rows/answer-shapes.types.ts";
import type { At, RowsRun } from "./code-host-rows/record-shapes.types.ts";

/**
 * An open pull request as the table of the queue reads it off the pull request listing. `auto_merge` keeps REST's own name and is whatever the listing carried (an object when auto-merge is requested, `null` when it is not):
 * `armedState` is the one place that reads it, beside the queue reading of {@link PullQueueNode}.
 */
export type OpenPullRow = Readonly<{
  number: number;
  /** The branch the pull request is from, or `?` for a listing that names none. */
  headRefName: string;
  /** The commit at its head, or `""` for a listing that names none. */
  headRefOid: string;
  updatedAt: string;
  /** Whether it is a draft; `null` when the listing carried no such flag (absent is never "not a draft"). */
  draft: boolean | null;
  /** The names of its labels. */
  labels: readonly string[];
  auto_merge: unknown;
}>;

/** One open pull request's reading by the merge queue: the auto-merge request and the queue seat GraphQL gives it, under GraphQL's own names. */
export type PullQueueNode = Readonly<{
  number: number;
  autoMergeRequest?: unknown;
  mergeQueueEntry: Readonly<{ state?: string; position?: number }> | null;
}>;

/** One check run of a commit: its name, its conclusion (lower case, `null` while it runs) and when it completed. */
export type CheckRunBrief = Readonly<{ name: string; conclusion: string | null; completedAt: string | null }>;

/** The merged pull request GitHub associates with a commit: its number, title and the names of its labels. */
export type OriginPull = Readonly<{ number: number; title: string; labels: readonly string[] }>;

/** What is left in the two pools the table spends, each read from the headers of a real call, or `null` for a pool that could not be read. */
export type ApiBudgetReading = Readonly<{ core: Pool | null; graphql: Pool | null }>;

/**
 * A read that is refused throws, or answers `null` where its name says so, and never an empty list: a caller reads a refusal as the unknown it is. Each operation runs the `run` its caller hands it, and runs `gh` itself when the caller hands none.
 */
export interface RowsQueue {
  /**
   * The sha of the tip of `main`, trimmed. THROWS when the read is refused.
   * @param request the repository whose `main` is read, and the caller's `run` when it keeps one
   */
  mainShaOf(request: At<{ repo: string }>): string;
  /**
   * How many check runs commit `sha` carries, as the number GitHub states (`NaN` for an answer that is not one: the caller decides what that means). THROWS when the read is refused.
   * @param request the repository and the commit `sha`, and the caller's `run` when it keeps one
   */
  checkRunTotalOf(request: At<{ repo: string; sha: string }>): number;
  /**
   * Dispatches `workflow` (a file name, `trunk.yml`) on the repository's default branch. A WRITE: THROWS when the dispatch is refused, and a caller that is told it did not happen must not assume it did.
   * @param request the repository, the `workflow` file to dispatch, and the caller's `run` when it keeps one
   */
  dispatchWorkflow(request: At<{ repo: string; workflow: string }>): void;
  /**
   * The newest `limit` runs of `workflow` in the repository the working directory is in (no repository is named): `{ headSha, conclusion, status, databaseId }` of each. `null` for an answer that is not a list. THROWS when the read is refused.
   * @param request the `workflow` file and the `limit` of runs to read, and the caller's `run` when it keeps one
   */
  checkoutWorkflowRunsOf(request: At<{ workflow: string; limit: number }>): ListedRun[] | null;

  /**
   * The open pull requests of `repo` against `main`, the newest hundred, with `number`, `headRefOid`, `autoMergeRequest`, `statusCheckRollup` and `isDraft` of each, as the listing answers them. THROWS when the read is refused or is not JSON.
   * @param request the repository, and the caller's `run` when it keeps one
   */
  openMainPullRollupsOf(request: At<{ repo: string }>): MainPullRollup[];

  /**
   * The newest `perPage` runs of the workflow file `workflow` (`trunk.yml`) on `main`, newest first, as the runs listing answers them; none where the answer carries no list. THROWS when the read is refused or is not JSON.
   * @param request the repository, the `workflow` file and the `perPage` of runs to read, and the caller's `run` when it keeps one
   */
  workflowRunsOnMain(request: At<{ repo: string; workflow: string; perPage: number }>): WorkflowRun[];

  /**
   * The runs of `workflow` on `main` for one `event=<name>` filter (`null` asks none, the primary's `trunk.yml` runs on `main` only), the newest ten: the run list the answer carries, or `null` when the answer carries none
   * (the workflow exists, or the answer is not about a workflow). THROWS when the read is refused, and with what `gh` printed on stderr, so a caller can tell a 404 (no such workflow) from a 403, a 5xx or a timeout; an answer
   * of JSON `null` is a refused read.
   * @param request the repository, the `workflow` file and the `eventFilter` (`null` for none), and the caller's `run` when it keeps one
   */
  trunkRunsOf(request: At<{ repo: string; workflow: string; eventFilter: string | null }>): WorkflowRun[] | null;
  /**
   * The annotations of check run `checkRunId` (an Actions job id is its check-run id); `null` for an answer that is not a list. THROWS when the read is refused or is not JSON.
   * @param request the repository and the `checkRunId`, and the caller's `run` when it keeps one
   */
  annotationsOfCheckRun(request: At<{ repo: string; checkRunId: number | string }>): CheckAnnotation[] | null;
  /**
   * The first pull request GitHub associates with commit `sha`, never one parsed out of a merge message; `null` when it has none or the answer is not a list. THROWS when the read is refused or is not JSON.
   * @param request the repository and the commit `sha`, and the caller's `run` when it keeps one
   */
  originPullOfCommit(request: At<{ repo: string; sha: string }>): OriginPull | null;

  /**
   * The open pull requests of `repo`, the first hundred of the listing; `null` for an answer that is not a list. THROWS when the read is refused or is not JSON.
   * @param request the repository, and the caller's `run` when it keeps one
   */
  openPullRowsOf(request: At<{ repo: string }>): OpenPullRow[] | null;
  /**
   * The queue reading of every open pull request of `repo` in ONE request (the first hundred); `null` for an answer that is not a list. THROWS when the read is refused or is not JSON: an empty list says "nobody is queued" and a refusal must not.
   * @param request the repository, and the caller's `run` when it keeps one
   */
  pullQueueStatesOf(request: At<{ repo: string }>): PullQueueNode[] | null;
  /**
   * Every check run of commit `sha`, all pages, as `{ name, conclusion, completedAt }` (a line the answer holds that is not JSON is left out). THROWS when the read is refused.
   * @param request the repository and the commit `sha`, and the caller's `run` when it keeps one
   */
  checkRunBriefsOf(request: At<{ repo: string; sha: string }>): CheckRunBrief[];
  /**
   * What is left in the core pool and in the GraphQL pool, each read from the response headers of a call of its own kind (`gh api -i`), THE FAILED CALL'S TOO: `run` exits non-zero on the 403 that says a pool is exhausted, and
   * the headers are on that error's `stdout`. `null` for a pool that could not be read, and `null` when neither could. NEVER throws: "could not ask" is `null`, which is not "nothing is left". `run` is the caller's and is REQUIRED.
   * @param request the repository, and the caller's `run`, which is required
   * @param request.repo the repository whose pools are read
   * @param request.run the caller's executor, which runs the call
   */
  apiBudgetOf(request: { repo: string; run: RowsRun }): ApiBudgetReading | null;
}
