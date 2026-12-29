import type { AsyncRowsRun, BranchedPullState, LabelEventRead, PullState, RowFacts, RunAnswer, RunnerRequest } from "../code-host-rows-facts.types.ts";
import type { OpenPullChecks, RowCommentRead } from "./answer-shapes.types.ts";
import type { RowsRun } from "./record-shapes.types.ts";

/**
 * The row-mode runners that carry a `gh` executor, synchronous and asynchronous, and the label-event, timeline and row reads made through them.
 */

export interface RowsRunnersAsync {
  /**
   * A row's `labeled` and `unlabeled` events, every page, oldest first. THROWS when the read is refused or a line is not JSON: a history that could not be read is never an empty one. `run` absent: the code host runs `gh` itself.
   * @param request the row to read
   * @param request.repo the repository, as `owner/name`
   * @param request.row the row's number
   * @param request.run the runner the read is made with, when the caller keeps its own
   */
  labelEventsOf(request: { repo: string; row: number; run?: RowsRun }): LabelEventRead[];
  /**
   * Takes every label in `labels` off row `number` of `repo` in ONE edit. THROWS when `gh` refuses.
   * @param request the row and the labels to take off
   * @param request.repo the repository, as `owner/name`
   * @param request.number the row's number
   * @param request.labels the labels to take off
   * @param request.run the runner the call is made with, when the caller keeps its own
   */
  removeLabelsFromRow(request: { repo: string; number: number; labels: readonly string[]; run?: RowsRun }): void;
  /**
   * The GraphQL answer, as text, naming the pull request that closed row `number` of `repo` (the last of its closing events). THROWS when the read is refused.
   * @param request the row to read
   * @param request.repo the repository, as `owner/name`
   * @param request.number the row's number
   * @param request.run the runner the read is made with, when the caller keeps its own
   */
  closingTimelineTextOf(request: { repo: string; number: number; run?: RowsRun }): string;
  /**
   * The `limit` most recently closed rows of `repo`, as the text of a JSON list of `{ number, title, closedAt, stateReason }`. THROWS when the read is refused.
   * @param request the rows to read
   * @param request.repo the repository, as `owner/name`
   * @param request.limit how many rows to read at most
   * @param request.run the runner the read is made with, when the caller keeps its own
   */
  closedRowListingTextOf(request: { repo: string; limit: number; run?: RowsRun }): string;
  /**
   * Every `labeled` and `unlabeled` event of the repository, every page, as one JSON object per line `{ number, event, label, at }`. THROWS when the read is refused.
   * @param request the repository to read
   * @param request.repo the repository, as `owner/name`
   * @param request.run the runner the read is made with, when the caller keeps its own
   */
  labelEventLogTextOf(request: { repo: string; run?: RowsRun }): string;
  /**
   * The `limit` newest pull requests of `repo` in any state, with the branch each was opened from. THROWS when the read is refused or is not JSON.
   * @param request the pull requests to read
   * @param request.repo the repository, as `owner/name`
   * @param request.limit how many pull requests to read at most
   * @param request.run the runner the read is made with, when the caller keeps its own
   */
  pullStatesOf(request: { repo: string; limit: number; run?: RowsRun }): BranchedPullState[];
  /**
   * Every pull request of `repo` opened from `branch`, in any state: an answer that is not a list is the empty list. THROWS when the read is refused or is not JSON.
   * @param request the pull requests to read
   * @param request.repo the repository, as `owner/name`
   * @param request.branch the branch the pull requests were opened from
   * @param request.run the runner the read is made with, when the caller keeps its own
   */
  pullStatesOfBranchIn(request: { repo: string; branch: string; run?: RowsRun }): PullState[];
  /**
   * A row's body, labels, state and close time as GitHub states them. THROWS when the read is refused or is not JSON.
   * @param request the row to read
   * @param request.repo the repository, as `owner/name`
   * @param request.number the row's number
   * @param request.run the runner the read is made with, when the caller keeps its own
   */
  rowFactsIn(request: { repo: string; number: number; run?: RowsRun }): RowFacts;
  /**
   * The open rows (`issues`, pull requests dropped) or pull requests of `repo` over REST, every page. THROWS when a page is not a list or the listing runs past its pages.
   * @param request the listing to read
   * @param request.repo the repository, as `owner/name`
   * @param request.kind whether the open issues or the open pull requests are listed
   * @param request.run the runner the read is made with, when the caller keeps its own
   */
  openRestListingOf(request: { repo: string; kind: "issues" | "pulls"; run?: RowsRun }): object[];
  /**
   * A row's body in `repo`. THROWS when the read is refused or is not JSON.
   * @param request the row to read
   * @param request.repo the repository, as `owner/name`
   * @param request.number the row's number
   * @param request.run the runner the read is made with, when the caller keeps its own
   */
  rowBodyIn(request: { repo: string; number: number; run?: RowsRun }): string;

  /** The program the code host starts, as the name core's leak guard judges argument lists under (`assertNoLeakInArgv`). */
  readonly command: string;
  /**
   * `gh`, as the process's own account, with the policy `request` names; the text it printed, THROWING as the program fails. A fake has no program, and its runner throws. A caller that keeps its own policy asks for a runner with it, so the process is the code host's.
   * @param request the policy the runner keeps, when it keeps one
   */
  runnerWith(request?: RunnerRequest): RowsRun;
  /**
   * {@link CodeHostRows.runnerWith}, answered as a promise. A fake's runner rejects.
   * @param request the policy the runner keeps, when it keeps one
   */
  asyncRunnerWith(request?: RunnerRequest): AsyncRowsRun;

  /**
   * Comments on row `number` of `repo` with `body`, handed over on standard input and not in an argument list. The code host starts the program itself, cut at `timeoutMs`. THROWS when the program fails, with what it printed.
   * @param request the comment to post
   * @param request.repo the repository, as `owner/name`
   * @param request.number the row's number
   * @param request.body the comment's text
   * @param request.timeoutMs the bound on the program, in milliseconds
   */
  commentOnRowByInput(request: { repo: string; number: string | number; body: string; timeoutMs: number }): void;
  /**
   * A row's number, state, title, body and labels as a read-only script reads it. THROWS when the read is refused or is not JSON.
   * @param request the row to read
   * @param request.repo the repository, as `owner/name`
   * @param request.number the row's number
   * @param request.run the runner the read is made with
   */
  rowSnapshotOf(request: { repo: string; number: number; run: RowsRun }): { number: number; state: string; title: string; body: string; labels: { name: string }[] };
  /**
   * The text of `gh api <args>`: the arguments after the verb, built by the caller (a path and its parameters). THROWS as the run does.
   * @param request the call to make
   * @param request.args the arguments after `gh api`
   * @param request.run the runner the call is made with
   */
  apiTextOf(request: { args: readonly string[]; run: RowsRun }): string;
  /**
   * One GET of REST `path`, with its response headers, conditional on `etag` when one is given. Never throws: how the call ended, for a caller that reads the status line itself.
   * @param request the call to make
   * @param request.path the REST path to read
   * @param request.etag the entity tag to be conditional on, or `null` for none
   * @param request.maxBuffer the most output the call may print
   */
  conditionalGetOf(request: { path: string; etag: string | null; maxBuffer: number }): RunAnswer;

  /**
   * A row as the chairman's answers read it: its state, its labels and every comment (body, time, the commenter's association). A row that is not `owner/name` and a positive number is a TypeError. REJECTS as the run does.
   * @param request the row to read
   * @param request.repo the repository, as `owner/name`
   * @param request.number the row's number
   * @param request.run the asynchronous runner the read is made with
   */
  readRowAsync(request: { repo: string; number: number; run: AsyncRowsRun }): Promise<{ state: string; labels: string[]; comments: { body: string; createdAt: string; authorAssociation: string }[] }>;
  /**
   * Comments on a row through the asynchronous runner.
   * @param request the comment to post
   * @param request.repo the repository, as `owner/name`
   * @param request.number the row's number
   * @param request.body the comment's text
   * @param request.run the asynchronous runner the call is made with
   */
  commentOnRowAsync(request: { repo: string; number: number; body: string; run: AsyncRowsRun }): Promise<void>;
  /**
   * Takes `label` off a row; a label that is already absent is done (GitHub's `Label does not exist`), and any other refusal rejects.
   * @param request the row and label
   * @param request.repo the repository, as `owner/name`
   * @param request.number the row's number
   * @param request.label the label's name
   * @param request.run the asynchronous runner the call is made with
   */
  removeLabelAsync(request: { repo: string; number: number; label: string; run: AsyncRowsRun }): Promise<void>;
  /**
   * Puts `label` on a row through the asynchronous runner.
   * @param request the row and label
   * @param request.repo the repository, as `owner/name`
   * @param request.number the row's number
   * @param request.label the label's name
   * @param request.run the asynchronous runner the call is made with
   */
  addLabelAsync(request: { repo: string; number: number; label: string; run: AsyncRowsRun }): Promise<void>;
  /**
   * Every comment of row `number` of `repo` (the list returns the oldest hundred), as a list; none where the answer carries no list.
   * @param request the row to read
   * @param request.repo the repository, as `owner/name`
   * @param request.number the row's number
   * @param request.run the asynchronous runner the read is made with
   */
  issueCommentsAsync(request: { repo: string; number: number; run: AsyncRowsRun }): Promise<RowCommentRead[]>;
  /**
   * The newest `limit` open pull requests of `repo` with their labels and check rollup.
   * @param request the pull requests to read
   * @param request.repo the repository, as `owner/name`
   * @param request.limit how many pull requests to read at most
   * @param request.run the asynchronous runner the read is made with
   */
  openPullChecksAsync(request: { repo: string; limit: number; run: AsyncRowsRun }): Promise<OpenPullChecks[]>;
  /**
   * One GET of REST `path`, parsed.
   * @param request the path to read
   * @param request.path the REST path to read
   * @param request.run the asynchronous runner the read is made with
   */
  restGetAsync(request: { path: string; run: AsyncRowsRun }): Promise<unknown>;
  /**
   * A pull request's review decision (`""` where the base requires none), or `null` for an answer that carries none.
   * @param request the pull request to read
   * @param request.repo the repository, as `owner/name`
   * @param request.number the pull request's number
   * @param request.run the asynchronous runner the read is made with
   */
  pullReviewDecisionAsync(request: { repo: string; number: number; run: AsyncRowsRun }): Promise<string | null>;
}
