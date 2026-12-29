import type { Pool as PoolReading } from "../../../gh/api-pool.types.ts";
import type { RowCommentRead, WorkflowRun } from "./answer-shapes.types.ts";
import type { AimedRun, ArmedNode, ArmingPullRead, ArmMergeSeams, At, BatchAnswer, BatchCall, BranchPull, ClosingIssue, GateRunOptions, GuardCheckRun, GuardPullRead, OpenPullNode, OutcomeRead, QueueEjection, QueuePull, QueueSeat, RecentClosesPull, RowsRun, SweepFacts } from "./record-shapes.types.ts";

/**
 * The row-mode reads the merge guard, the arming path and the merge-queue sweep make of pull requests, with the gate's own executor and its batch of calls.
 */

export interface RowsMergeGuardReads {
  /**
   * The `gh` arguments that ask whether one pull request is armed (`approved-unqueued.ts` runs them through its own `run`).
   * @param pr the pull request to ask about
   * @param pr.number the pull request's number
   * @param pr.repo the repository, as `owner/name`
   */
  armedQueryArgs(pr: { number: string | number; repo: string }): string[];
  /** PURE. Is the pull request armed, given the armed query's node: merged, auto-merging, or sitting in the merge queue?
   * @param node the armed query's node for the pull request
   */
  armedFromApi(node: ArmedNode): boolean;
  /** PURE. Which of the three armed states it is in, or `null` when nobody has armed it.
   * @param node the armed query's node for the pull request
   */
  armedReason(node: ArmedNode): string | null;
  /**
   * The armed query's node for one pull request. Throws when the read is refused.
   * @param request the pull request to read
   * @param request.number the pull request's number
   * @param request.repo the repository, as `owner/name`
   * @param request.run the runner the call is made with, when the caller keeps its own
   */
  armedNodeOf(request: At<{ number: string | number; repo: string }>): ArmedNode;
  /**
   * Why the pull request needs no arm, or `null` when nobody has armed it. Throws when the read is refused.
   * @param request the pull request to read
   * @param request.number the pull request's number
   * @param request.repo the repository, as `owner/name`
   * @param request.run the runner the call is made with, when the caller keeps its own
   */
  armedReasonOf(request: At<{ number: string; repo: string }>): string | null;
  /**
   * The `gh` arguments that ask for a pull request's merge-queue history.
   * @param pr the pull request to ask about
   * @param pr.number the pull request's number
   * @param pr.repo the repository, as `owner/name`
   */
  ejectionQueryArgs(pr: { number: string | number; repo: string }): string[];
  /**
   * PURE. Was the pull request ejected from the queue for failed checks with its head unmoved since? `null` is "the answer carried no history", never "not ejected".
   * @param pr the pull request's merge-queue facts, as the query answered them
   * @param pr.mergeQueueEntry the pull request's merge-queue entry, if it has one
   * @param pr.timelineItems the pull request's timeline events
   * @param pr.headRefOid the commit the pull request's head is at
   * @param pr.holdEvents the events of a person's hold on the pull request
   */
  queueEjectionOf(pr: { mergeQueueEntry?: unknown; timelineItems?: { nodes?: unknown }; headRefOid?: unknown; holdEvents?: { nodes?: unknown } } | null): QueueEjection | null;
  /**
   * The merge queue's history of one pull request: `null` when the answer carries none. Throws when the read is refused.
   * @param request the pull request to read
   * @param request.number the pull request's number
   * @param request.repo the repository, as `owner/name`
   * @param request.run the runner the call is made with, when the caller keeps its own
   */
  readQueueEjection(request: At<{ number: string | number; repo: string }>): QueueEjection | null;

  /**
   * PURE. The numbers of a row's open blockers from its blocked-by edges, or `null` for a list that cannot be trusted whole.
   * @param row the row whose blocked-by edges are read
   * @param row.blockedBy the row's blocked-by connection, as GitHub gives it
   */
  openBlockersOf(row: { blockedBy?: { nodes?: unknown; totalCount?: unknown } } | null): number[] | null;
  /**
   * The open blockers of one row, or `null` for a list that cannot be trusted whole. Throws when the read is refused.
   * @param request the row to read
   * @param request.repo the repository, as `owner/name`
   * @param request.number the row's number
   * @param request.run the runner the call is made with, when the caller keeps its own
   */
  openBlockersOfRow(request: At<{ repo: string; number: number }>): number[] | null;
  /**
   * The labels of one row. Throws when the read is refused.
   * @param request the row to read
   * @param request.repo the repository, as `owner/name`
   * @param request.number the row's number
   * @param request.run the runner the call is made with, when the caller keeps its own
   */
  labelsOfRow(request: At<{ repo: string; number: number }>): string[];
  /**
   * The bodies of the comments already on a pull request. Throws when the read is refused or the answer carries no list.
   * @param request the pull request to read
   * @param request.repo the repository, as `owner/name`
   * @param request.number the pull request's number
   * @param request.run the runner the call is made with, when the caller keeps its own
   */
  readPullComments(request: At<{ repo: string; number: string | number }>): { body: string }[];
  commentOnPull(request: At<{ repo: string; number: string | number; body: string }>): void;
  addLabelsToPull(request: At<{ repo: string; number: string; labels: readonly string[] }>): void;
  /**
   * The labels, body, state and author `arm-pr` decides on. Throws when the read is refused.
   * @param request the pull request to read
   * @param request.repo the repository, as `owner/name`
   * @param request.number the pull request's number
   * @param request.run the runner the call is made with, when the caller keeps its own
   */
  readPullForArming(request: At<{ repo: string; number: string }>): ArmingPullRead;
  /**
   * The state of a pull request (`OPEN`, `MERGED`, `CLOSED`), or `null` for an answer that carries none. Throws when the read is refused.
   * @param request the pull request to read
   * @param request.repo the repository, as `owner/name`
   * @param request.number the pull request's number
   * @param request.run the runner the call is made with, when the caller keeps its own
   */
  pullStateOf(request: At<{ repo: string; number: string }>): string | null;
  /**
   * The write: requests auto-merge (merge commit). Its success is not the evidence that it took. Throws when refused.
   * @param request the pull request to arm
   * @param request.repo the repository, as `owner/name`
   * @param request.number the pull request's number
   * @param request.run the runner the call is made with, when the caller keeps its own
   */
  armPullAuto(request: At<{ repo: string; number: string | number }>): void;
  /** Why a pull request in `state` has nothing left to arm, or `null` when it is open or its state is unknown. */
  settledReason(state: string | null): string | null;
  /**
   * Arms the merge, and when GitHub refuses, asks whether the pull request settled or was armed meanwhile before believing the refusal. `armed: false` carries why nothing was left to arm. Throws a refusal
   * that nothing explains. This is the procedure `CodeHost.armMerge` is built on.
   * @param request the pull request to arm
   * @param request.number the pull request's number
   * @param request.repo the repository, as `owner/name`
   * @param request.run the runner the call is made with, when the caller keeps its own
   * @param seams the sleep, the attempts, the interval and the error reporting of the arm, each optional
   */
  armMergeOf(request: At<{ number: string; repo: string }>, seams?: ArmMergeSeams): { armed: boolean; reason: string };
  /**
   * One page of the trunk workflow's runs on `main`, newest first. Throws when the read is refused.
   * @param request the page to read
   * @param request.repo the repository, as `owner/name`
   * @param request.workflow the workflow's file name
   * @param request.page the page's number
   * @param request.perPage how many runs a page holds
   * @param request.run the runner the call is made with, when the caller keeps its own
   */
  trunkRunsPage(request: At<{ repo: string; workflow: string; page: number; perPage: number }>): WorkflowRun[];
  readQueueSeat(request: At<{ repo: string; number: string }>): QueueSeat;
  /**
   * The write: enqueues the pull request with node id `id` at the front of the merge queue, expecting its head to be `headOid`.
   * @param request the pull request to move
   * @param request.id the pull request's node id
   * @param request.headOid the commit the pull request's head is expected to be at
   * @param request.run the runner the call is made with, when the caller keeps its own
   */
  jumpToFront(request: At<{ id: string; headOid: string }>): void;
  /**
   * The command a person runs to take a pull request out of the merge queue by hand.
   * @param id the pull request's node id
   */
  dequeueByHandCommand(id: string): string;
  /**
   * The GraphQL pool as the arming credential reads it, or `null` when the answer carries no headers. Never throws.
   * @param run the runner the read is made with, when the caller keeps its own
   */
  graphqlPoolOf(run?: RowsRun): PoolReading | null;

  /**
   * The `gh` arguments that list the open pull requests against `main` with the armed rule's fields.
   * @param repository the repository, as `owner/name`
   */
  openPullRequestsQueryArgs(repository: string): string[];
  /**
   * Those pull requests as nodes. Throws when the read is refused.
   * @param request the repository to read
   * @param request.repo the repository, as `owner/name`
   * @param request.run the runner the call is made with, when the caller keeps its own
   */
  readOpenPullNodes(request: At<{ repo: string }>): OpenPullNode[];
  isMergedPull(request: At<{ repo: string; number: string }>): boolean;
  isArmedPull(request: At<{ repo: string; number: string }>): boolean;
  readSweepFacts(request: At<{ repo: string; number: string }>): SweepFacts;
  /**
   * Whether the head is in a fork, or `null` when that could not be read.
   * @param request the pull request to read
   * @param request.repo the repository, as `owner/name`
   * @param request.number the pull request's number
   * @param request.run the runner the call is made with, when the caller keeps its own
   */
  isCrossRepositoryPull(request: At<{ repo: string; number: string }>): boolean | null;
  /**
   * The open pull requests with the fields the outside home of arming decides on. Throws when the read is refused.
   * @param request the pull requests to read
   * @param request.repo the repository, as `owner/name`
   * @param request.limit how many pull requests to read at most
   * @param request.run the runner the call is made with, when the caller keeps its own
   */
  readOutsideArmListed(request: At<{ repo: string; limit: number }>): unknown;

  requiredContextsOf(request: At<{ repo: string }>): string[] | null;
  checkRunsOfCommit(request: At<{ repo: string; sha: string }>): GuardCheckRun[];
  mainTipDateOf(request: At<{ repo: string }>): string | null;
  behindByOf(request: At<{ repo: string; head: string }>): number | null;
  closingIssuesOf(request: At<{ repo: string; number: number }>): ClosingIssue[];
  recentClosesPrsOf(request: At<{ repo: string }>): RecentClosesPull[];
  pullForGuard(request: At<{ repo: string; number: number }>): GuardPullRead;
  pullForCiGate(request: At<{ repo: string; number: number }>): GuardPullRead;
  pullOutcomeOf(request: At<{ repo: string; number: number }>): OutcomeRead;
  openPullsOfBranch(request: At<{ repo: string; branch: string }>): BranchPull[];

  openPullsForQueue(request?: { run?: RowsRun }): QueuePull[];
  mergeQueuedPull(request: At<{ number: number }>): string;
  compareWithMain(request: At<{ repo: string; branch: string }>): { ahead_by?: number; commits?: { sha: string; commit?: { message?: string } }[] };
  deleteBranchOf(request: At<{ repo: string; branch: string }>): void;

  /**
   * THE GATE'S EXECUTOR'S PROCESS: `gh`, run to completion or cut at the bound (a call that hits it throws with `code: "ETIMEDOUT"`), aimed at the repository the call names. The gate wraps it in its memo and its budget; the
   * plugin starts the process. A fake has no `gh`, and its `gateRun` throws.
   * @param options the bound on a call, and whether its stderr is captured
   */
  gateRun(options: GateRunOptions): AimedRun;
  /**
   * Several calls started at once, so they wait together: one answer per call, in order. THROWS when the batch did not finish (the caller then runs its calls one by one). A fake has no `gh`, and its `runTogether` throws.
   * @param request the batch to run
   * @param request.calls the calls, each with its arguments and repository
   * @param request.env the environment the calls run in
   * @param request.callMs the bound on each call, in milliseconds
   * @param request.graceMs how long the batch may run past the bound of its calls, in milliseconds
   * @param request.maxBuffer the most output a call may print
   */
  runTogether(request: { calls: BatchCall[]; env: NodeJS.ProcessEnv; callMs: number; graceMs: number; maxBuffer: number }): BatchAnswer[];

  /**
   * The `unlabeled` events of a row: which label, and when.
   * @param request the row to read
   * @param request.repo the repository, as `owner/name`
   * @param request.number the row's number
   * @param request.run the runner the read is made with
   */
  unlabeledEventsOf(request: { repo: string; number: number; run: RowsRun }): { name: string; at: string }[];
  /**
   * When `label` was applied to a row (ISO times, oldest first); `repo` absent is the repository the call is aimed at.
   * @param request the label and the row to read
   * @param request.repo the repository, as `owner/name`, when not the one the call is aimed at
   * @param request.number the row's number
   * @param request.label the label's name
   * @param request.run the runner the read is made with
   */
  labeledEventTimesOf(request: { repo?: string; number: number; label: string; run: RowsRun }): string[];
  /**
   * The login that applied `label` LAST, or `null` when no event shows one.
   * @param request the label and the row to read
   * @param request.number the row's number
   * @param request.label the label's name
   * @param request.run the runner the read is made with
   */
  newestLabellerOf(request: { number: number; label: string; run: RowsRun }): string | null;
  /**
   * A row's comments as the chairman's check reads them: author, time, and the first 200 characters.
   * @param request the row to read
   * @param request.number the row's number
   * @param request.run the runner the read is made with
   */
  commentActivityOf(request: { number: number; run: RowsRun }): { author: string; at: string; body: string }[];
  /**
   * A row's `labeled`, `unlabeled` and `commented` events, projected to what the answer checks read.
   * @param request the row to read
   * @param request.repo the repository, as `owner/name`
   * @param request.number the row's number
   * @param request.run the runner the read is made with
   */
  rowTimelineOf(request: { repo: string; number: number; run: RowsRun }): { event: string; label?: { name: string }; actor?: string; id?: number; created_at: string }[];
  /**
   * An item a wait names, as GitHub states it for the fields a wait reads.
   * @param request the item to read
   * @param request.repo the repository, as `owner/name`
   * @param request.number the item's number
   * @param request.run the runner the read is made with
   */
  waitRefOf(request: { repo: string; number: number; run: RowsRun }): { state?: string; closed_at: string | null; updated_at: string | null; merged_at: string | null; labels?: string[] };
  /**
   * The incident item `ref` (`#889` or `owner/repo#889`) names.
   * @param request the incident to read
   * @param request.ref the incident's reference
   * @param request.run the runner the read is made with
   */
  incidentItemOf(request: { ref: string; run: RowsRun }): { open: boolean; labels: string[]; body: string };
  rowBodyOf(request: { number: number; run: RowsRun }): string;
  /**
   * A row's state and its NEWEST comment, or `null` when the row could not be read whole. Never throws.
   * @param request the row to read
   * @param request.repo the repository, as `owner/name`
   * @param request.number the row's number
   * @param request.run the runner the read is made with
   */
  rowStateAndNewestComment(request: { repo: string; number: number; run: RowsRun }): { state: string; lastComment: { body: string; createdAt: string } | null } | null;
  /**
   * The facts a `Ready-when-unblocked` promotion decides on.
   * @param request the row to read
   * @param request.repo the repository, as `owner/name`
   * @param request.number the row's number
   * @param request.run the runner the read is made with
   */
  rowForPromotion(request: { repo: string; number: number; run: RowsRun }): { labels: string[]; state: string; body: string; blockedBy: { nodes?: { number?: number; state?: string }[] } };
  /**
   * One page of the tracker's issue events, newest first, as the milestone clock reads them (GitHub's parse: the gate refuses what is not a list).
   * @param request the page to read
   * @param request.repo the repository, as `owner/name`
   * @param request.page the page's number
   * @param request.pageSize how many events a page holds
   * @param request.run the runner the read is made with
   */
  issueEventsPage(request: { repo: string; page: number; pageSize: number; run: RowsRun }): unknown;
  /**
   * One page of `repo`'s closed pull requests, most recently updated first, as the milestone clock reads them.
   * @param request the page to read
   * @param request.repo the repository, as `owner/name`
   * @param request.page the page's number
   * @param request.pageSize how many pull requests a page holds
   * @param request.run the runner the read is made with
   */
  closedPullsPage(request: { repo: string; page: number; pageSize: number; run: RowsRun }): unknown;
  /**
   * Whether a tag exists on `repo`, or `null` when the read failed. Never throws.
   * @param request the tag to look for
   * @param request.repo the repository, as `owner/name`
   * @param request.tag the tag's name
   * @param request.run the runner the read is made with
   */
  tagExistsOn(request: { repo: string; tag: string; run: RowsRun }): boolean | null;
  /**
   * The last `last` comments of each named row in ONE call, or `null` when the call was refused or its answer is not whole. Never throws.
   * @param request the rows to read
   * @param request.repo the repository, as `owner/name`
   * @param request.numbers the numbers of the rows to read
   * @param request.last how many of each row's newest comments to read
   * @param request.run the runner the read is made with
   */
  newestCommentsOf(request: { repo: string; numbers: number[]; last: number; run: RowsRun }): Map<number, RowCommentRead[]> | null;
  /**
   * The `limit` most recently updated closed rows, under the tick's refusal memory, or `null` when the answer carries none.
   * @param request the rows to read
   * @param request.limit how many rows to read at most
   * @param request.run the runner the read is made with
   */
  recentlyClosedRowsOf(request: { limit: number; run: AimedRun }): { number: number; closedAt: string | null; updatedAt: string | null }[] | null;
}
