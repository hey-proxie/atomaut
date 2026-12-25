// @ts-check
import type { AsyncRowsRun } from "./code-host-rows-facts.types.ts";
import type { RowsPullwork } from "./code-host-rows-pullwork.types.ts";
import type { RowsAudit } from "./code-host-rows-audit.types.ts";
import type { RowsClosing } from "./code-host-rows-closing.types.ts";
import type { RowsClasses } from "./code-host-rows-classes.types.ts";
import type { RowsQueue } from "./code-host-rows-queue.types.ts";
import type { RowsReadouts } from "./code-host-rows-readouts.types.ts";
import type { RowsPlumbing } from "./code-host-rows-plumbing.types.ts";
import type { RowsRun, RowsTracker, GithubAdapterOptions, GithubTicketAdapter, ApprovalFacts, ApprovalReview, KeyedComment, RestReview, DisarmSeat, CiJob, RedRun, CommentRead, OpenIncidentRead, ClosedIncidentRead, OpenPullHeads, OpenPullRead, QueueEntry, ReadGh, TestsFirstFacts, LabelledRead, ClaimedRow, SinceRead, Page, At } from "./code-host-rows/record-shapes.types.ts";
import type { RowsMergeGuardReads } from "./code-host-rows/merge-guard-reads.types.ts";
import type { RowsRowWrites } from "./code-host-rows/row-writes-and-pull-reads.types.ts";
import type { RowsRowFacts } from "./code-host-rows/row-and-pull-facts.types.ts";
import type { RowsRunnersAsync } from "./code-host-rows/runners-and-async-row-reads.types.ts";
import type { RowsReleaseReads } from "./code-host-rows/release-and-window-reads.types.ts";
export type { RowsRun, RowsTracker, RowsHelpers, RowsReadHelpers, RowsProjectHelpers, GithubAdapterOptions, GithubTicketAdapter, ApprovalFacts, ApprovalReview, KeyedComment, RestReview, DisarmSeat, CiJob, RedRun, CommentRead, OpenIncidentRead, ClosedIncidentRead, OpenPullHead, OpenPullHeads, OpenPullRead, QueueEntry, ReadGh, TestsFirstFacts, LabelledRead, ClaimedRow, SinceRead, Page, At, ArmedNode, OpenPullNode, QueueEjection, HoldEvent, HoldEvents, ArmingPullRead, QueueSeat, SweepFacts, GuardCheckRun, ClosingIssue, RecentClosesPull, GuardPullRead, OutcomeRead, BranchPull, QueuePull, ArmMergeSeams, AimedRun, GateRunOptions, BatchCall, BatchAnswer, RequiredContexts, ActionsJob, ClosedLabelledRow } from "./code-host-rows/record-shapes.types.ts";


/**
 * Row mode's GitHub operations (contract 1.7). Each is the function `src/ticket-port/<file>.ts` held, with its file named in its comment; `src/ticket-port/` keeps a delegating copy of each so a caller's import
 * does not change, and the delegates call the activated code host's `rows`.
 * A plugin serves one concern, so row mode is an optional group of the code host contract rather than a second plugin: a code host without it serves ticket mode only.
 * A read that failed throws, or answers `null` where its name says so, never an empty list, which would read as nothing being there.
 */
// eslint-disable-next-line clean-code/ts-types-in-types-file -- the needs-chairman-writers test (A11-499) exempts this file as the rows contract, and moving the interface would make its signatures count as writers
export interface CodeHostRows extends RowsPullwork, RowsAudit, RowsClosing, RowsClasses, RowsQueue, RowsReadouts, RowsPlumbing,
  RowsMergeGuardReads, RowsRowWrites, RowsRowFacts, RowsRunnersAsync, RowsReleaseReads {
  /**
   * How the operations act. `through-run`: on the `run` their caller hands them, which carries the caller's policy (the GitHub plugin's, until the callers move into it). `on-its-own-state`: on
   * the host's own state, ignoring `run`, which is what a fake does. The contract suite asks a refused `run` of the first and has nothing to refuse in the second.
   */
  readonly acts: "through-run" | "on-its-own-state";
  /** The kind of tracker the adapter's items belong to: `ItemRef.tracker`. */
  readonly tracker: string;
  /** How many rows a connection page holds, which a caller sizing a window by pages needs. */
  readonly sincePageSize: number;
  /** How many project items a page of an issue's board membership holds. */
  readonly projectItemsPage: number;
  /** The query the adapter's open-items read sends, for a test that holds it to GitHub's GraphQL pool. */
  readonly openItemsQuery: string;
  /** The core pool's probe, as arguments: `gh api user -i`. */
  readonly corePoolProbe: readonly string[];

  /** The GitHub adapter of the ticket port (`github-adapter.ts`): the four operations ADR 0046 rules, the bulk open-items read and the blocker edge.
   * @param options the adapter's `gh` runner, the repository it reads, and its optional settings
   */
  ticketAdapter(options: GithubAdapterOptions): GithubTicketAdapter;

  latestApprovals(reviews: ApprovalReview[]): ApprovalReview[];
  /**
   * What `approvalHeadReasons` needs for pull request `number` of `repo`, or `null` for "could not ask": never "covered", never "no approvals".
   * @param pull the pull request to read
   * @param pull.repo the repository, as `owner/name`
   * @param pull.number the pull request's number
   * @param pull.head the commit the pull request's head is at
   * @param run the runner the read is made with, when the caller keeps its own
   */
  approvalFactsOf(pull: { repo: string; number: number; head: string }, run?: RowsRun): ApprovalFacts | null;

  /**
   * The comments of row `row` made since `since` whose body starts with `marker`: one paginated REST read.
   * @param request the row whose comments are read
   * @param request.repo the repository, as `owner/name`
   * @param request.row the row's number
   * @param request.marker the text a comment's body starts with
   * @param request.since the time the comments must be made at or after
   * @param request.run the runner the call is made with
   */
  keyedCommentsOf(request: { repo: string; row: number; marker: string; since: string; run: RowsRun }): KeyedComment[];
  /**
   * Posts a comment on row `row`, with `body`.
   * @param request the comment to post
   * @param request.repo the repository, as `owner/name`
   * @param request.row the row's number
   * @param request.body the comment's text
   * @param request.run the runner the call is made with
   */
  postRowComment(request: { repo: string; row: number; body: string; run: RowsRun }): void;
  /**
   * Files a new row in `repo` with `labels` and answers its number; a create that prints no row URL is thrown.
   * @param request the row to file
   * @param request.repo the repository, as `owner/name`
   * @param request.title the row's title
   * @param request.labels the names of the labels to put on the row
   * @param request.body the row's body
   * @param request.run the runner the call is made with
   */
  createRow(request: { repo: string; title: string; labels: string[]; body: string; run: RowsRun }): number;
  /**
   * Replaces the body of comment `id` of `repo` (any comment of a row) with `body`. THROWS when the write is refused. From `approved-unqueued.ts` (the day's reading), `work-tick.ts` (the tick's record and its standing heartbeat comment) and `tracker-comment.ts` (a tracker comment's replacement).
   * @param request the comment to replace
   * @param request.repo the repository, as `owner/name`
   * @param request.id the comment's id
   * @param request.body the comment's new text
   * @param request.run the runner the call is made with
   */
  editComment(request: { repo: string; id: number; body: string; run: RowsRun }): void;
  reviewsOf(request: { repo: string; number: number; run: RowsRun }): RestReview[];
  /**
   * The most recently updated `window` merged pull requests of `repo`, each with its approving reviews and merge-queue entries, in one GraphQL read.
   * @param request the window to read
   * @param request.repo the repository, as `owner/name`
   * @param request.window how many merged pull requests to read
   * @param request.run the runner the call is made with
   */
  mergedWindowOf(request: { repo: string; window: number; run: RowsRun }): unknown;
  /**
   * The open pull requests of `repo` with the JSON fields `fields` names (`approved-unqueued-reads.ts`'s `openPullsOf`).
   * @param request the pull requests to read
   * @param request.repo the repository, as `owner/name`
   * @param request.fields the JSON fields to ask for
   * @param request.run the runner the call is made with
   */
  openPullFieldsOf(request: { repo: string; fields: string; run: RowsRun }): unknown;

  readDisarmSeat(request: At<{ number: string; repo: string }>): DisarmSeat;
  disableAutoMergeOf(request: At<{ number: string; repo: string }>): void;

  /**
   * Boards a filed row: the card (only when the issue is not on the board at all), its Status, then its labels last.
   * @param request the row to board
   * @param request.repo the repository, as `owner/name`
   * @param request.number the row's number
   * @param request.owner the owner of the project board
   * @param request.projectNumber the number of the project board
   * @param request.status the Status option to set
   * @param request.labels the names of the labels to put on the row
   * @param request.run the runner the call is made with
   */
  boardFiledRow(request: { repo: string; number: number; owner: string; projectNumber: number; status: string; labels: string[]; run: RowsRun }): void;

  briefChairmanOnPull(request: { repo: string; number: number; label: string; body: string; run: RowsRun }): void;

  headOfChange(repository: string, number: string | number, run: RowsRun): string;
  checkRunsOfHead(repository: string, head: string, run: RowsRun): { checks: CiJob[]; total: number };
  /**
   * The runs of a workflow on the default branch for one event filter, as the host's answer carries them.
   * @param repository the repository, as `owner/name`
   * @param runs which runs to list
   * @param runs.workflow the workflow's file name
   * @param runs.eventFilter the `event=<name>` filter the runs are asked for
   * @param run the runner the read is made with
   */
  workflowRunsOf(repository: string, runs: { workflow: string; eventFilter: string }, run: RowsRun): any[];
  jobsOfRun(repository: string, runId: string | number, run: RowsRun): CiJob[];
  failedLogOfRun(repository: string, runId: string | number, run: RowsRun): string;
  /**
   * `OPEN` or `CLOSED` (upper-cased), or `""` for an answer that carries no state.
   * @param repository the repository, as `owner/name`
   * @param number the row's or pull request's number
   * @param run the runner the read is made with
   */
  stateOfRow(repository: string, number: string | number, run: RowsRun): string;
  /**
   * The run the red check of a pull request belongs to, or `null` when the head has moved or no Actions job is red.
   * @param repository the repository, as `owner/name`
   * @param head the pull request at the head the caller read
   * @param head.number the pull request's number
   * @param head.head8 the first eight characters of that head commit
   * @param run the runner the reads are made with
   */
  redRunOfHead(repository: string, head: { number: string | number; head8: string }, run: RowsRun): RedRun | null;
  rerunFailedJobsOf(repository: string, runId: string | number, run: RowsRun): void;

  closeRowWithComment(request: { row: number; repo: string; comment: string; run: RowsRun }): void;

  /**
   * Every comment of `repo` made at or after `since`, or `null` for "could not ask". `run` returns what `gh api --paginate --slurp` printed, parsed.
   * @param request the comments to read
   * @param request.repo the repository, as `owner/name`
   * @param request.since the time the comments must be made at or after
   * @param request.run the runner that returns the parsed answer
   */
  commentsSince(request: { repo: string; since: number; run: (arguments_: string[]) => unknown[] | null }): CommentRead[] | null;

  /**
   * One GET of a REST `path`, with its headers and the status line, as the gate's conditional reads send it.
   * @param path the REST path to read
   * @param etag the entity tag to be conditional on, or `null` for none
   */
  conditionalGetArgs(path: string, etag: string | null): string[];
  /**
   * One pull request's detail, asking the fields `fields` names.
   * @param number the pull request's number
   * @param fields the JSON fields to ask for
   */
  pullViewArgs(number: number, fields: string): string[];

  pullTextOf(repository: string, number: number | string, run: RowsRun): string;
  branchRefTextOf(repository: string, branch: string, run: RowsRun): string;
  addedFilesTextOf(repository: string, number: number | string, run: RowsRun): string;
  /**
   * The raw text of one file as a commit holds it.
   * @param repository the repository, as `owner/name`
   * @param file the file to read
   * @param file.path the file's path in the repository
   * @param file.ref the commit to read the file at
   * @param run the runner the read is made with
   */
  fileAtTextOf(repository: string, file: { path: string; ref: string }, run: RowsRun): string;
  defaultBranchFileTextOf(repository: string, path: string, run: RowsRun): string;

  commentOnIssue(request: { repo: string; issue: number | string; body: string; run: RowsRun }): void;

  openIncidentsOf(repository: string, run: RowsRun): OpenIncidentRead[] | null;

  readOpenPullHeads(repository: string, run: RowsRun, limit: number): OpenPullHeads;

  /**
   * The open pull requests of `repo` with their bodies, or `null` for "could not ask" (`plugins/github/pulls/open-pulls.ts`'s `openPullsOf`).
   * @param repository the repository, as `owner/name`
   * @param run the runner the read is made with
   */
  openPullBodiesOf(repository: string, run: RowsRun): OpenPullRead[] | null;

  outsideArmListArgs(repository: string, limit: number): string[];
  readyPullRequest(request: At<{ number: number; repo: string; undo?: boolean }>): void;

  ensureTriageLabel(request: { repo: string; label: string; description: string; run: RowsRun }): void;

  isIssueOnBoard(issueNumber: number, options: { read: ReadGh; tracker?: RowsTracker }): boolean;
  boardItemOf(issueNumber: number, read: ReadGh, tracker: RowsTracker): any | undefined;

  pullRequestFieldsOf(request: { repo: string; number: number; fields: string; run: RowsRun }): Record<string, any> | null;

  queueEntriesOf(request: { repo: string; branch: string; run: RowsRun }): QueueEntry[];
  mergeGroupRunCountOf(request: { repo: string; sha: string; run: RowsRun }): number;
  dequeuePullRequestOf(request: At<{ pullId: string }>): void;

  jobLogOf(repository: string, jobId: number, run: RowsRun): string;
  closedIncidentsOf(repository: string, run: RowsRun): ClosedIncidentRead[] | null;
  createIncident(tracker: string, incident: { title: string; body: string }, run: RowsRun): void;
  /**
   * Comments on an incident item, then closes it. Throws when a write is refused.
   * @param tracker the tracker the incident item is in
   * @param closing the item to close
   * @param closing.number the incident item's number
   * @param closing.comment the comment left before the close
   * @param run the runner the writes are made with
   */
  closeIncident(tracker: string, closing: { number: number; comment: string }, run: RowsRun): void;

  /** For a test: a fresh process, which asks again what a limit refused. */
  forgetRefusedReads(): void;
  isRowsByLabelRead(arguments_: readonly string[]): boolean;
  /**
   * Any GraphQL list read of the tick, under the one refusal memory: a refusal for a limit stops the rest of the tick's asking and names the resource.
   * @param request the read to make
   * @param request.what the name of the resource read, for a refusal's message
   * @param request.run the runner the read is made with
   * @param request.log where the read's progress is written, when the caller wants it
   * @param request.read the read itself
   */
  readUnlessRefused<T>(request: { what: string; run: RowsRun; log?: (line: string) => void; read: () => T }): T;
  /**
   * The rows of one tracker in `state` that carry `label`, each as the `select` asked, or a THROW when they could not be read whole.
   * @param ask the label, state, fields and repository to read
   */
  readRowsByLabel(ask: LabelledRead): any[];
  /**
   * Every open row that is `in-progress`, with body, labels and `blockedBy` edges. Throws when the list could not be read whole.
   * @param request the rows to read
   * @param request.run the runner the read is made with
   * @param request.repo the repository, as `owner/name`, when not the one the working directory belongs to
   * @param request.log where the read's progress is written, when the caller wants it
   */
  readClaimedRows(request: { run: RowsRun; repo?: string; log?: (line: string) => void }): ClaimedRow[];

  /**
   * The `gh` arguments of one page of a window read.
   * @param ask the window read the page belongs to
   * @param after the cursor the page begins after, or `null` for the first page
   */
  sincePageArguments(ask: SinceRead, after: string | null): string[];
  isSinceRead(arguments_: readonly string[]): boolean;
  /**
   * One page, parsed. A payload that is not a connection THROWS: "could not read" is never an empty page.
   * @param raw the answer of the page, as text
   * @param ask the window read the page belongs to
   */
  parsePage(raw: string, ask: SinceRead): Page;
  /**
   * Folds one page into the rows so far; `next` is the cursor of the page still to read, or `null` when the read is whole. Throws the helpers' `WindowCutShort` when the window is too long.
   * @param request the page to fold in
   * @param request.ask the window read the page belongs to
   * @param request.rows the rows read so far
   * @param request.page the page to fold in
   * @param request.pagesRead how many pages have been read so far
   */
  foldPage(request: { ask: SinceRead; rows: any[]; page: Page; pagesRead: number }): { rows: any[]; next: string | null };
  readRowsSince(request: { ask: SinceRead; run: RowsRun; log?: (line: string) => void }): any[];
  /**
   * {@link CodeHostRows.readRowsSince} for a caller that holds an ASYNC `run` (the chairman's watch, contract 1.11): every page through that run, the rows in the shape `gh <kind> list --json` gave. REJECTS as the run does, and as the window is cut short.
   * @param request the window to read
   * @param request.ask the window read to make
   * @param request.run the asynchronous runner the pages are read through
   */
  readRowsSinceAsync(request: { ask: SinceRead; run: AsyncRowsRun }): Promise<any[]>;
  /**
   * A node in the shape `gh <kind> list --json` gave: a connection property (`{ nodes: [...] }`) is its array.
   * @param node the node to read
   */
  asListJson(node: Record<string, unknown>): Record<string, unknown>;
  /**
   * The pull requests merged, with the fields asked, in `gh pr list --json` shape.
   * @param request the pull requests to read
   * @param request.repo the repository, as `owner/name`
   * @param request.select the GraphQL fields to ask for
   * @param request.run the runner the read is made with
   * @param request.window the time the merges must be at or after, with how many pages to read, or the newest merges to read
   * @param request.base the branch the pull requests merged into, when not the default
   */
  readMergedPullRequests(request: { repo: string; select: string; run: RowsRun; window: { since: string; maxPages?: number } | { newest: number }; base?: string }): Record<string, unknown>[];

  /**
   * The facts for PR `number` of `repo` closing `rows`, or `undefined` when no row names a test file. Throws when a read is refused or an answer does not parse.
   * @param request the pull request and the rows it closes
   * @param request.repo the repository, as `owner/name`
   * @param request.number the pull request's number
   * @param request.head the commit the pull request's head is at
   * @param request.author the login of the pull request's author, or `null` when unknown
   * @param request.rows the rows the pull request closes
   * @param request.pathsOf reads the test-file paths out of a row's body
   * @param request.isApproval says whether a review's body is an approval with the line
   * @param run the runner the reads are made with, when the caller keeps its own
   */
  testsFirstReadsOf(request: {
    repo: string; number: number; head: string; author: string | null; rows: { repo: string; number: number }[];
    pathsOf: (rowBody: string) => string[]; isApproval: (reviewBody: string) => boolean;
  }, run?: RowsRun): TestsFirstFacts | undefined;

  /**
   * THE PLUGIN'S OWN `gh`, for the callers of the rows that have not moved yet and hold no `run` of their own (the merge guard's `lookups.gh`, which row claims and sweeps import, and the verdicts the arming
   * path hands one). TRANSITIONAL: it goes with the last of them, in the last step of A11-160. A fake has no `gh`, and its `ownRun` throws.
   */
  readonly ownRun: RowsRun;
}
