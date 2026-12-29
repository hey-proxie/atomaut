/** Types of code-host-rows-pullwork. */

import type { HeldTargetRow, ListedRow } from "./code-host-rows/answer-shapes.types.ts";
import type { RowsRun } from "./code-host-rows/record-shapes.types.ts";

/** The head of a pull request: the branch it was opened from and the commit it is at. */
export type PullHead = { ref: string; oid: string };

/** The login `gh` authors a pull request as, or why none of the reads that can say answered: one reason per read, in the order they were tried. */
export type AuthoringLogin = { login: string } | { failures: string[] };

/** What a pull request's auto-merge reads as: `autoMergeRequest` is `null` when it is not armed (or has merged), and `state` is GitHub's word for the pull request. */
export type AutoMergeRead = { autoMergeRequest?: unknown; state?: unknown };

/**
 * The row a hold waits on, as the hold reads it: its state, the names of its labels, the open pull requests that GitHub resolves as closing it, and the row itself (its body and comments, for the waits it declares).
 * `closedByPullRequestsReferences` lists a pull request that is open or MERGED, and a merged one has closed the row, so on an OPEN row every reference is an open pull request.
 */
export type HoldTargetRead = { state: "open" | "closed"; labels: string[]; openPullRequests: { number: number; repo: string }[]; row: HeldTargetRow };

/** One page of the pull requests' head branches, or why the answer is not one: the words the caller refuses in (it is neither a refusal, which throws, nor a page). */
export type HeadRefsPage = { refs: string[] } | { unreadable: string };

/** An open pull request as the lifetime sweep decides on it: GitHub's own fields, as the listing printed them. */
export type SweptPull = { number: number; headRefName: string; createdAt: string; isDraft: boolean; labels: { name: string }[]; mergeStateStatus: string };

/**
 * Each member is a named operation of what a caller asks, never a `gh` command line. A member takes the `run` its caller hands it where the caller keeps its own executor, and none returns an empty list for "could not ask":
 * a refused read throws, or answers `null` where its name says so. Each caller keeps its policy: how the program is run is the runner it asks the code host for (`runnerWith`), and what it decides from an answer is its own.
 */
export interface RowsPullwork {
  /** The arguments of the pull request write `mode` (`create` or `edit`) given the arguments `rest` the author passed. */
  pullWriteArguments(mode: string, rest: readonly string[]): string[];
  /**
   * The arm that follows a CREATE, as arguments: auto-merge with a merge commit on the pull request the create made, named by `--head` when it was passed and otherwise by the tree's own `branch` (but only with `--repo`, since
   * GitHub refuses `--repo` with no selector; without it the checkout's own branch is read). `[]` when `--repo` is given and no branch is known, so the step is not sent at all rather than sent in the form GitHub refuses.
   * The wrapper may HOLD a create for a rate limit, so the arm and the label that follow it are written down as argument lists, to travel with the held call and be made after it.
   * @param request the arguments the author passed, and the tree's branch when one is known
   * @param request.rest the arguments the author passed to the create
   * @param request.branch the branch of the checkout, or null when none is known
   */
  armArgumentsAfterCreate(request: { rest: readonly string[]; branch: string | null }): string[][];
  /**
   * The label `label` put on the pull request a create made, as arguments, named as {@link armArgumentsAfterCreate} names it; `[]` when it cannot be.
   * @param request the arguments the author passed, the tree's branch, and the label
   * @param request.rest the arguments the author passed to the create
   * @param request.branch the branch of the checkout, or null when none is known
   * @param request.label the label to put on the pull request
   */
  labelArgumentsAfterCreate(request: { rest: readonly string[]; branch: string | null; label: string }): string[][];
  /**
   * The arguments that make the label `name` with `description` in `repo`, or in the checkout's own repository when `repo` is `null`.
   * @param request the label to make, and the repository it is made in
   * @param request.name the name of the label
   * @param request.description the description the label is given
   * @param request.repo the repository the label is made in, or null for the checkout's own
   */
  labelCreateArguments(request: { name: string; description: string; repo: string | null }): string[];

  /**
   * Whether `repo` (the checkout's own when absent) has the label `name`. A 404 is `false`; any other failure THROWS, because "could not ask" and "absent" are different states.
   * @param request the label to look for, the repository it is looked for in, and the runner that asks the code host
   * @param request.name the name of the label
   * @param request.repo the repository to look in, or the checkout's own when absent
   * @param request.run the runner that asks the code host
   */
  isLabelPresentForOpening(request: { name: string; repo?: string; run: RowsRun }): boolean;
  /**
   * The head of pull request `number` of `repo`, over REST (the core pool, not the GraphQL one that runs out). THROWS when the read is refused or is not JSON.
   * @param request the pull request to read, and the runner that asks the code host
   * @param request.repo the repository the pull request is in
   * @param request.number the pull request's number
   * @param request.run the runner that asks the code host
   */
  pullHeadForOpening(request: { repo: string; number: string; run: RowsRun }): PullHead | null;
  /**
   * The body of row `number` of `repo`, over REST, as GitHub printed it. THROWS when the read is refused.
   * @param request the row to read, and the runner that asks the code host
   * @param request.repo the repository the row is in
   * @param request.number the row's number
   * @param request.run the runner that asks the code host
   */
  rowBodyForOpening(request: { repo: string; number: number; run: RowsRun }): string;
  /**
   * The commit `repo` holds `branch` at; `null` when the repository answers 404 (it holds no such branch). Any other failure THROWS, and is never read as absent.
   * @param request the branch to read, and the runner that asks the code host
   * @param request.repo the repository that holds the branch
   * @param request.branch the name of the branch
   * @param request.run the runner that asks the code host
   */
  branchHeadForOpening(request: { repo: string; branch: string; run: RowsRun }): string | null;
  /**
   * The login the next pull request is authored as: from `GET /user` and, where that is refused (an installation token answers 403), from the GraphQL viewer. Answers the reasons when neither read says: an empty answer is
   * a failure too, not a login. Never throws for a refused read; what to do with the reasons is the caller's.
   * @param request the runner that asks the code host
   * @param request.run the runner that asks the code host
   */
  authoringLoginOf(request: { run: RowsRun }): AuthoringLogin;

  /**
   * The names of the labels of pull request `number` of `repo`; `null` when the answer could not be had or does not carry a list of named labels (never `[]` for a failure: nobody holds it is the answer that hands out a hold).
   * @param request the pull request, and the runner that asks the code host
   * @param request.repo the repository the pull request is in
   * @param request.number the pull request's number
   * @param request.run the runner that asks the code host
   */
  heldPullLabelsOf(request: { repo: string; number: number; run: RowsRun }): string[] | null;
  /**
   * Adds (`how` is `add`) or takes off (`remove`) `label` on pull request `number`. A refused write THROWS. When `createdWith` (a description) is given and an `add` is refused because the repository has no such label, the label
   * is made with it (forced) and added ONCE MORE: any other failure, and a failed make, is rethrown as it was.
   * @param request the label to add or take off, and the pull request it is on
   * @param request.repo the repository the pull request is in
   * @param request.number the pull request's number
   * @param request.label the name of the label
   * @param request.how whether the label is added or removed
   * @param request.createdWith the description the label is made with when it has to be made, when given
   * @param request.run the runner that asks the code host
   */
  editHeldPullLabel(request: { repo: string; number: number; label: string; how: "add" | "remove"; createdWith?: string; run: RowsRun }): void;
  /**
   * A pull request's auto-merge request and state, or `null` when the answer could not be had.
   * @param request the pull request, and the runner that asks the code host
   * @param request.repo the repository the pull request is in
   * @param request.number the pull request's number
   * @param request.run the runner that asks the code host
   */
  autoMergeOfHeldPull(request: { repo: string; number: number; run: RowsRun }): AutoMergeRead | null;
  /**
   * A pull request's auto-merge request, aimed at `repo` when it is given (and the checkout's own otherwise). THROWS when the read is refused or is not JSON.
   * @param request the pull request, and the runner that asks the code host
   * @param request.number the pull request's number
   * @param request.repo the repository the pull request is in, or the checkout's own when absent
   * @param request.run the runner that asks the code host
   */
  autoMergeRequestOfHeldPull(request: { number: number; repo?: string; run: RowsRun }): AutoMergeRead;
  /**
   * Turns auto-merge on, with a merge commit. A refused write THROWS; its exit is not the evidence that it took.
   * @param request the pull request to arm, and the runner that asks the code host
   * @param request.number the pull request's number
   * @param request.repo the repository the pull request is in, or the checkout's own when absent
   * @param request.run the runner that asks the code host
   */
  armHeldPull(request: { number: number; repo?: string; run: RowsRun }): void;
  /**
   * Turns auto-merge off. A refused write THROWS (it does so when auto-merge was never enabled); its exit is not the evidence that it took.
   * @param request the pull request to disarm, and the runner that asks the code host
   * @param request.number the pull request's number
   * @param request.repo the repository the pull request is in, or the checkout's own when absent
   * @param request.run the runner that asks the code host
   */
  disarmHeldPull(request: { number: number; repo?: string; run: RowsRun }): void;
  /**
   * The row `number` of `repo` that a hold waits on; `null` when it could not be read, is not open or closed, or its labels or closing references are not lists (a pull request number reads `null`).
   * @param request the row to read, and the runner that asks the code host
   * @param request.repo the repository the row is in
   * @param request.number the row's number
   * @param request.run the runner that asks the code host
   */
  holdTargetRowOf(request: { repo: string; number: number; run: RowsRun }): HoldTargetRead | null;

  /**
   * The number of the first open pull request of `branch` in `repo`; `null` when there is none. THROWS when the read is refused or is not JSON.
   * @param request the branch to look for, and the runner that asks the code host
   * @param request.repo the repository the branch is in
   * @param request.branch the name of the branch
   * @param request.run the runner that asks the code host
   */
  openPullNumberOfBranch(request: { repo: string; branch: string; run: RowsRun }): number | null;

  /**
   * One page (`pageSize` of them, oldest first) of the head branch of every pull request of `repo`, in any state. THROWS when the read is refused; `{ unreadable }` for an answer that is not a list of refs.
   * @param request the page to read, and the runner that asks the code host
   * @param request.repo the repository whose pull requests are read
   * @param request.page the page to read
   * @param request.pageSize how many pull requests a page holds
   * @param request.run the runner that asks the code host
   */
  pullHeadRefsPageOf(request: { repo: string; page: number; pageSize: number; run: RowsRun }): HeadRefsPage;
  /**
   * The newest `limit` open pull requests of the checkout's repository with the fields the sweep decides on. THROWS when the read is refused, is not JSON or is not a list.
   * @param request the pull requests to list, and the runner that asks the code host
   * @param request.limit how many pull requests to list at most
   * @param request.run the runner that asks the code host
   */
  openPullsForSweep(request: { limit: number; run: RowsRun }): SweptPull[];
  /**
   * Comments on pull request `number` of the checkout's own repository. A refused write THROWS.
   * @param request the pull request, the comment, and the runner that asks the code host
   * @param request.number the pull request's number
   * @param request.body the text of the comment
   * @param request.run the runner that asks the code host
   */
  commentOnCheckoutPull(request: { number: number; body: string; run: RowsRun }): void;
  /**
   * Closes pull request `number` of the checkout's own repository, keeping its branch. A refused write THROWS.
   * @param request the pull request to close, and the runner that asks the code host
   * @param request.number the pull request's number
   * @param request.run the runner that asks the code host
   */
  closeCheckoutPull(request: { number: number; run: RowsRun }): void;
  /**
   * The newest `limit` pull requests of `repo` in any state with the fields the `Stop` hook decides ownership on. THROWS when the read is refused, is not JSON or is not a list.
   * @param request the pull requests to list, and the runner that asks the code host
   * @param request.repo the repository whose pull requests are listed
   * @param request.limit how many pull requests to list at most
   * @param request.run the runner that asks the code host
   */
  pullsListedForStop(request: { repo: string; limit: number; run: RowsRun }): ListedRow[];
}
