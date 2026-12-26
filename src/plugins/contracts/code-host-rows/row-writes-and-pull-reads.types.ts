import type { LabelEvent, MarkedComment, TierFacts } from "../code-host-rows-facts.types.ts";
import type { RowsRun, AimedRun, RequiredContexts, ActionsJob, ClosedLabelledRow } from "./record-shapes.types.ts";

/**
 * The row-mode writes to a tracker row (its comments, labels, body and project fields), and the pull request, branch and CI reads the row modules make beside them.
 */

export interface RowsRowWrites {
  /**
   * Comments on row `number`.
   * @param request the comment to post
   * @param request.number the row's number
   * @param request.body the comment's text
   * @param request.aim the repository the comment is aimed at, when not the one the call is aimed at
   * @param request.run the runner the call is made with
   */
  commentOnRow(request: { number: number | string; body: string; aim?: string; run: AimedRun }): void;
  /**
   * The bodies of the comments already on row `number`.
   * @param request the row to read
   * @param request.number the row's number
   * @param request.run the runner the read is made with
   */
  commentBodiesOfRow(request: { number: number | string; run: RowsRun }): string[];
  addLabelToRow(request: { number: number | string; label: string; run: RowsRun }): void;
  removeLabelFromRow(request: { number: number | string; label: string; run: RowsRun }): void;
  setRowBody(request: { number: number | string; body: string; run: RowsRun }): void;
  ensureLabel(request: { name: string; description: string; run: RowsRun }): void;
  /**
   * Files a row with one label and answers what `gh` printed (the new row's URL).
   * @param request the row to file
   * @param request.title the row's title
   * @param request.label the name of the label to put on the row
   * @param request.body the row's body
   * @param request.run the runner the call is made with
   */
  fileLabelledRow(request: { title: string; label: string; body: string; run: RowsRun }): string;
  /**
   * Adds a label through the labels endpoint, which creates a label that does not exist yet.
   * @param request the label to add
   * @param request.repo the repository, as `owner/name`
   * @param request.number the row's number
   * @param request.label the label's name
   * @param request.run the runner the call is made with
   */
  addLabelToRowByApi(request: { repo: string; number: number; label: string; run: RowsRun }): void;
  markPullReady(request: { number: number | string; repo?: string; run: RowsRun }): void;
  addRowToProject(request: { owner: string; projectNumber: number; url: string; run: RowsRun }): void;
  setProjectStatus(request: { owner: string; projectNumber: number; url: string; status: string; run: RowsRun }): void;

  /**
   * Which checks can block a merge on `main`: the rulesets first, branch protection when they give nothing. Never throws.
   * @param request the repository to read
   * @param request.run the runner the read is made with
   * @param request.repo the repository, as `owner/name`, when not the one the working directory belongs to
   */
  readRequiredContexts(request: { run: RowsRun; repo?: string }): RequiredContexts;
  /**
   * `main`'s tip commit and committer date as GitHub states them, or `null` for an answer that is not JSON.
   * @param request the read to make
   * @param request.run the runner the read is made with
   */
  mainTipOf(request: { run: RowsRun }): { sha?: unknown; date?: unknown } | null;
  /**
   * Every pull request opened from `branch` in any state, or `null` when the answer is not a list.
   * @param request the pull requests to read
   * @param request.branch the branch the pull requests were opened from
   * @param request.limit how many pull requests to read at most
   * @param request.run the runner the read is made with
   */
  pullsOfBranch(request: { branch: string; limit: number; run: RowsRun }): { number: number; state: string }[] | null;
  /**
   * The newest 100 merged pull requests, or `null` when the answer is not a list.
   * @param request the read to make
   * @param request.run the runner the read is made with
   */
  newestMergedPulls(request: { run: RowsRun }): { number: number; headRefName: string; mergedAt: string; title: string; labels: { name: string }[] }[] | null;
  /**
   * The arguments that list the open pull requests with the JSON fields named: the gate runs them through its own executor.
   * @param limit how many pull requests to list at most
   * @param fields the JSON fields to list
   */
  openPullListArgs(limit: number, fields: string): string[];
  pullFileNamesOf(request: { number: number; run: RowsRun }): string[];
  commitShasOf(request: { repo: string; number: number; run: RowsRun }): string[];
  compareDiffOf(request: { repo: string; base: string; head: string; run: RowsRun }): string;
  failingCheckNamesAt(request: { repo: string; commit: string; run: RowsRun }): string[];
  checkRunSummariesAt(request: { repo: string; commit: string; run: RowsRun }): { id: number; name: string; summary: unknown }[];
  // eslint-disable-next-line clean-code/ts-no-null-and-undefined -- GitHub's run list: conclusion is null while a run has not finished (plugins/github/rows/pulls/gate-pull-reads.ts:247 passes it through), and left out when withConclusion is false (gate-pull-reads.ts:246)
  mergeGroupRunsOf(request: { repo: string; withConclusion: boolean; run: RowsRun }): { id: number; head_branch: string; conclusion?: string | null; created_at: string }[];
  jobsOfMergeGroupRun(request: { repo: string; runId: number; run: RowsRun }): ActionsJob[];
  actionsJobOf(request: { repo: string; jobId: string; run: RowsRun }): ActionsJob;
  /**
   * The open rows, newest `limit`, with the JSON fields named. THROWS when the answer parses but is not a list.
   * @param request the rows to read
   * @param request.limit how many rows to read at most
   * @param request.fields the JSON fields to list
   * @param request.run the runner the read is made with
   */
  openRowsOf(request: { limit: number; fields: string; run: RowsRun }): any[];
  /**
   * The repository's labels that start with `prefix`, or `null` when the answer is not a list.
   * @param request the labels to read
   * @param request.prefix the text the labels' names start with
   * @param request.run the runner the read is made with
   */
  labelNamesWithPrefix(request: { prefix: string; run: RowsRun }): string[] | null;
  /**
   * The rows among `numbers` that are closed and still carry the claim, with their comments and the pull requests that cross-reference them.
   * @param request the rows to read
   * @param request.repo the repository, as `owner/name`
   * @param request.aim the repository the call is aimed at, when not the one the call names
   * @param request.numbers the numbers of the rows to read
   * @param request.claimLabel the label that marks a claim
   * @param request.run the runner the read is made with
   */
  closedClaimedRowsOf(request: { repo: string; aim?: string; numbers: number[]; claimLabel: string; run: AimedRun }): { number: number; labels: { name: string }[]; comments: { body: string; createdAt: string; author: { login: string | undefined } }[]; closedByPullRequestsReferences: { number: number; headRefName: string; title: string }[] }[];
  /**
   * The closed rows or pull requests carrying any of the named labels, in ONE aliased read under the tick's refusal memory, or `null` when the answer is not whole.
   * @param request the rows to read
   * @param request.names the names of the labels to match
   * @param request.kind whether issues or pull requests are read
   * @param request.run the runner the read is made with
   */
  closedRowsCarryingLabels(request: { names: string[]; kind: "issues" | "pullRequests"; run: RowsRun }): ClosedLabelledRow[] | null;

  /**
   * The title and the comments of row `number` of `repo` (a missing list is an empty one). THROWS when the read is refused or is not JSON.
   * @param request the row to read
   * @param request.repo the repository, as `owner/name`
   * @param request.number the row's number
   * @param request.run the runner the read is made with
   */
  titleAndCommentsOf(request: { repo: string; number: number; run: RowsRun }): { title: string; comments: any[] };
  /**
   * The names of the labels on row `number` of `repo`, or `null` when the answer carries no list of labels. THROWS when the read is refused.
   * @param request the row to read
   * @param request.repo the repository, as `owner/name`
   * @param request.number the row's number
   * @param request.run the runner the read is made with
   */
  labelNamesOfRow(request: { repo: string; number: number; run: RowsRun }): string[] | null;
  /**
   * GitHub's word for the state of row `number` (`OPEN`, `CLOSED`) in `repo`, or in the repository the call is aimed at when `repo` is absent. THROWS when the read is refused.
   * @param request the row to read
   * @param request.number the row's number
   * @param request.repo the repository, as `owner/name`, when not the one the call is aimed at
   * @param request.run the runner the read is made with
   */
  rowStateOf(request: { number: number; repo?: string; run: RowsRun }): string;
  /**
   * The labels, body and title of row `number` of `repo`. THROWS when the read is refused or the answer carries no list of labels.
   * @param request the row to read
   * @param request.repo the repository, as `owner/name`
   * @param request.number the row's number
   * @param request.run the runner the read is made with
   */
  labelsBodyTitleOf(request: { repo: string; number: number; run: RowsRun }): TierFacts;
  /**
   * Closes row `number` of the repository the call is aimed at, with `comment`.
   * @param request the row to close
   * @param request.number the row's number
   * @param request.comment the closing comment's text
   * @param request.run the runner the call is made with
   */
  closeHomeRowWithComment(request: { number: number; comment: string; run: RowsRun }): void;
  /**
   * Files a row with every one of `labels` and answers what `gh` printed (the new row's URL).
   * @param request the row to file
   * @param request.title the row's title
   * @param request.body the row's body
   * @param request.labels the names of the labels to put on the row
   * @param request.run the runner the call is made with
   */
  fileRowWithLabels(request: { title: string; body: string; labels: readonly string[]; run: RowsRun }): string;
  /**
   * The last event that put `label` on row `number` or took it off, or `null` when it never had one. THROWS when the read is refused.
   * @param request the row and label to read
   * @param request.number the row's number
   * @param request.label the label's name
   * @param request.run the runner the read is made with
   */
  lastLabelEventOf(request: { number: number; label: string; run: RowsRun }): LabelEvent | null;
  /**
   * Every comment on row `number`, each with whether its body carries `marker`. THROWS when the read is refused.
   * @param request the row to read
   * @param request.number the row's number
   * @param request.marker the text a comment's body is checked for
   * @param request.run the runner the read is made with
   */
  markedCommentsOf(request: { number: number; marker: string; run: RowsRun }): MarkedComment[];
  /**
   * Whether pull request `number` of `repo` sits in the merge queue. THROWS when the read is refused.
   * @param request the pull request to read
   * @param request.repo the repository, as `owner/name`
   * @param request.number the pull request's number
   * @param request.run the runner the read is made with
   */
  isPullQueued(request: { repo: string; number: number; run: RowsRun }): boolean;
  /**
   * `open` or `closed` (a merged pull request is closed) for pull request `number` of `repo`, or `null` for any other word. THROWS when the read is refused.
   * @param request the pull request to read
   * @param request.repo the repository, as `owner/name`
   * @param request.number the pull request's number
   * @param request.run the runner the read is made with
   */
  pullStateWordOf(request: { repo: string; number: number; run: RowsRun }): "open" | "closed" | null;
  /**
   * Whether issue or pull request `number` of `repo` is open, and its labels; `null` for a reference that does not exist (GitHub's 404). THROWS when the read is refused otherwise.
   * @param request the issue or pull request to read
   * @param request.repo the repository, as `owner/name`
   * @param request.number the number of the issue or pull request
   * @param request.run the runner the read is made with
   */
  issueStateAndLabelsOf(request: { repo: string; number: number; run: RowsRun }): { open: boolean; labels: string[] } | null;
  /**
   * When the first comment of row `number` of `repo` whose body starts with `prefix` was made (the text GitHub gives), or `null` when none does. THROWS when the read is refused.
   * @param request the row to read
   * @param request.repo the repository, as `owner/name`
   * @param request.number the row's number
   * @param request.prefix the text the comment's body starts with
   * @param request.pageSize how many comments a page holds
   * @param request.run the runner the read is made with
   */
  firstCommentTimeStartingWith(request: { repo: string; number: number; prefix: string; pageSize: number; run: RowsRun }): string | null;
  /**
   * `gh`, as the process's own account, cut at `timeoutMs`: for a caller that hands the runner on to a reader that has not moved (the trace's, step 8), and for the claim, whose writes must not be cut by the plugin's own
   * bound. `withoutGitEnv` takes the variables a hook sets (`GIT_DIR`, ...) off each call's environment, as the claim's spawn helper always did. A fake has no `gh`, and its runner throws.
   * @param timeoutMs the bound on a call, in milliseconds
   * @param options the runner's options, when it takes any
   * @param options.withoutGitEnv whether the variables a hook sets are taken off each call's environment
   */
  ownRunWithin(timeoutMs: number, options?: { withoutGitEnv?: boolean }): RowsRun;
  /** TRANSITIONAL, with the trace's reader (step 8): the answer of `gh api <args>`, parsed as JSON, on the `run` the caller hands over. THROWS when the read is refused or is not JSON.
   * @param request the REST call to read
   * @param request.args the arguments of `gh api`
   * @param request.run the runner the call is made with
   */
  readRestJson(request: { args: string[]; run: RowsRun }): any;
}
