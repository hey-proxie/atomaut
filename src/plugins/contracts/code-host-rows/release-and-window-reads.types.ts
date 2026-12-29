import type { ComparisonPage, CreatedDiscussionAnswer, DiscussionCategoriesAnswer, DiscussionEditionsAnswer, IssuePageAnswer, IssueSince, LabeledEventRecord, LabelledRowBrief, ListedRow, ListedRun, MilestoneRecord, NamingPull, OrgComment, ReleaseJob, ReleaseRecord, ReleaseRun, RoadmapNode } from "./answer-shapes.types.ts";
import type { RowsRun } from "./record-shapes.types.ts";

/**
 * The row-mode reads and writes of releases, discussions and time windows, and the team, workflow and board reads that the release and window modules make.
 */

export interface RowsReleaseReads {
  /**
   * The repositories a team reaches, one per line: `<owner/name>` and the five permission flags (admin, maintain, push, triage, pull), tab-separated; every page.
   * @param request the team to read
   * @param request.org the organization the team belongs to
   * @param request.team the team's slug
   * @param request.run the runner the read is made with
   */
  teamRepositoriesTextOf(request: { org: string; team: string; run: RowsRun }): string;
  /**
   * The latest `merged_at` among the newest-updated `window` closed pull requests of `repo`, printed raw (`null` for none).
   * @param request the pull requests to read
   * @param request.repo the repository, as `owner/name`
   * @param request.window how many closed pull requests to read at most
   * @param request.run the runner the read is made with
   */
  lastMergeTextOf(request: { repo: string; window: number; run: RowsRun }): string;
  /**
   * The newest `window` runs of the release workflow on `main`: `{ id, event, status, conclusion, sha, createdAt, updatedAt, url }` of each.
   * @param request the runs to read
   * @param request.repo the repository, as `owner/name`
   * @param request.window how many runs to read at most
   * @param request.run the runner the read is made with
   */
  releaseRunsOf(request: { repo: string; window: number; run: RowsRun }): ReleaseRun[];
  /**
   * The jobs of a run of the release workflow: `named` is `{ name, conclusion }` of each, `failed` the failed jobs with the names of their failed steps.
   * @param request the run to read
   * @param request.repo the repository, as `owner/name`
   * @param request.runId the run's id
   * @param request.window how many runs were read, for the bound on the reading
   * @param request.shape which of the two shapes to return
   * @param request.run the runner the read is made with
   */
  releaseJobsOf(request: { repo: string; runId: number; window: number; shape: "named" | "failed"; run: RowsRun }): ReleaseJob[];
  /**
   * The names of the files in `.changeset/` on `main`, read from its git tree. THROWS when the read is refused or the answer says it was cut short (A11-540).
   * @param request the repository to read
   * @param request.repo the repository, as `owner/name`
   * @param request.run the runner the read is made with
   */
  changesetNamesOf(request: { repo: string; run: RowsRun }): string[];
  /**
   * The newest `limit` open rows of `repo` with their number and labels.
   * @param request the rows to read
   * @param request.repo the repository, as `owner/name`
   * @param request.limit how many rows to read at most
   * @param request.run the runner the read is made with
   */
  openRowLabelsOf(request: { repo: string; limit: number; run: RowsRun }): LabelledRowBrief[];
  /**
   * The newest `limit` open pull requests of `repo` with number, body, branch and labels.
   * @param request the pull requests to read
   * @param request.repo the repository, as `owner/name`
   * @param request.limit how many pull requests to read at most
   * @param request.run the runner the read is made with
   */
  openPullsNamingRowsOf(request: { repo: string; limit: number; run: RowsRun }): NamingPull[];

  /**
   * The commit a tag or sha names, as `<sha> <parent shas, comma-joined>`.
   * @param request the ref to read
   * @param request.repo the repository, as `owner/name`
   * @param request.ref the tag or sha to read
   * @param request.run the runner the read is made with
   */
  commitAndParentsTextOf(request: { repo: string; ref: string; run: RowsRun }): string;
  /**
   * Every release of `repo`, drafts included, out of the pages.
   * @param request the repository to read
   * @param request.repo the repository, as `owner/name`
   * @param request.run the runner the read is made with
   */
  releasesOf(request: { repo: string; run: RowsRun }): ReleaseRecord[];
  /**
   * Whether `repo` has issues enabled.
   * @param request the repository to read
   * @param request.repo the repository, as `owner/name`
   * @param request.run the runner the read is made with
   */
  hasIssuesEnabled(request: { repo: string; run: RowsRun }): boolean;
  /**
   * The pages of the comparison `base...head`: the status once, and the commits of `head` that `base` lacks.
   * @param request the comparison to read
   * @param request.repo the repository, as `owner/name`
   * @param request.base the base ref of the comparison
   * @param request.head the head ref of the comparison
   * @param request.run the runner the read is made with
   */
  compareRangeOf(request: { repo: string; base: string; head: string; run: RowsRun }): ComparisonPage[];
  /**
   * The merge commit of pull request `number` of `repo`, and when it merged.
   * @param request the pull request to read
   * @param request.repo the repository, as `owner/name`
   * @param request.number the pull request's number
   * @param request.run the runner the read is made with
   */
  pullMergeOf(request: { repo: string; number: number; run: RowsRun }): { mergeCommit: { oid?: string } | null; mergedAt: string | null };

  /**
   * One page of the repository's issues, from the cursor `after` or the first: GraphQL's response, whose shape is the caller's to check.
   * @param request the page to read
   * @param request.repo the repository, as `owner/name`
   * @param request.after the cursor the page begins after, or `null` for the first page
   * @param request.run the runner the read is made with
   */
  issuePageOf(request: { repo: string; after: string | null; run: RowsRun }): IssuePageAnswer;
  /**
   * Every milestone of `repo`, open and closed.
   * @param request the repository to read
   * @param request.repo the repository, as `owner/name`
   * @param request.run the runner the read is made with
   */
  allMilestonesOf(request: { repo: string; run: RowsRun }): MilestoneRecord[];
  /**
   * The repository's id and its Discussion categories (id and slug of each): the response's `data`.
   * @param request the repository to read
   * @param request.owner the repository's owner
   * @param request.name the repository's name
   * @param request.run the runner the read is made with
   */
  discussionCategoriesOf(request: { owner: string; name: string; run: RowsRun }): DiscussionCategoriesAnswer;
  /**
   * The newest hundred Discussions of a category (id, title, url of each): the response's `data`.
   * @param request the category to read
   * @param request.owner the repository's owner
   * @param request.name the repository's name
   * @param request.categoryId the category's id
   * @param request.run the runner the read is made with
   */
  discussionEditionsOf(request: { owner: string; name: string; categoryId: string; run: RowsRun }): DiscussionEditionsAnswer;
  /**
   * Creates a Discussion: the response's `data` (`createDiscussion.discussion.url`).
   * @param request the Discussion to create
   * @param request.repositoryId the repository's id
   * @param request.categoryId the category's id
   * @param request.title the Discussion's title
   * @param request.body the Discussion's body
   * @param request.run the runner the call is made with
   */
  createDiscussion(request: { repositoryId: string; categoryId: string; title: string; body: string; run: RowsRun }): CreatedDiscussionAnswer;
  /**
   * Replaces the body of a Discussion: the response's `data`.
   * @param request the Discussion to update
   * @param request.discussionId the Discussion's id
   * @param request.body the Discussion's new body
   * @param request.run the runner the call is made with
   */
  updateDiscussion(request: { discussionId: string; body: string; run: RowsRun }): unknown;
  /**
   * Whether `tag` has a release and whether it is a draft; `null` when there is none or it cannot be read.
   * @param request the tag to read
   * @param request.repo the repository, as `owner/name`
   * @param request.tag the tag's name
   * @param request.run the runner the read is made with
   */
  draftReleaseOf(request: { repo: string; tag: string; run: RowsRun }): { isDraft: boolean } | null;
  /**
   * Creates a DRAFT release for `tag` with `file` attached.
   * @param request the release to create
   * @param request.repo the repository, as `owner/name`
   * @param request.tag the tag's name
   * @param request.file the file to attach
   * @param request.title the release's title
   * @param request.notes the release's notes
   * @param request.run the runner the call is made with
   */
  createDraftRelease(request: { repo: string; tag: string; file: string; title: string; notes: string; run: RowsRun }): void;
  /**
   * Uploads `file` to the release of `tag`, replacing an asset of the same name.
   * @param request the asset to upload
   * @param request.repo the repository, as `owner/name`
   * @param request.tag the tag's name
   * @param request.file the file to upload
   * @param request.run the runner the call is made with
   */
  uploadReleaseAsset(request: { repo: string; tag: string; file: string; run: RowsRun }): void;
  /**
   * The newest `limit` rows of `repo` in `state` with the JSON fields `fields` names.
   * @param request the rows to read
   * @param request.repo the repository, as `owner/name`
   * @param request.state whether open or closed rows are read
   * @param request.limit how many rows to read at most
   * @param request.fields the JSON fields to list
   * @param request.run the runner the read is made with
   */
  rowsListedIn(request: { repo: string; state: "open" | "closed"; limit: number; fields: string; run: RowsRun }): ListedRow[];
  /**
   * The newest `limit` pull requests of `repo` in `state` with the JSON fields `fields` names.
   * @param request the pull requests to read
   * @param request.repo the repository, as `owner/name`
   * @param request.state whether open or merged pull requests are read
   * @param request.limit how many pull requests to read at most
   * @param request.fields the JSON fields to list
   * @param request.run the runner the read is made with
   */
  pullsListedIn(request: { repo: string; state: "open" | "merged"; limit: number; fields: string; run: RowsRun }): ListedRow[];
  /**
   * Every row of `repo` (pull requests left out) updated since `since`, one JSON object per line: `{ number, state, createdAt, closedAt, labels }`; paged, not capped.
   * @param request the rows to read
   * @param request.repo the repository, as `owner/name`
   * @param request.since the time the rows must be updated at or after
   * @param request.run the runner the read is made with
   */
  windowRowsTextOf(request: { repo: string; since: string; run: RowsRun }): string;
  /**
   * How many comments of row `issue` since `since` open with `title`, summed over the pages.
   * @param request the comments to count
   * @param request.repo the repository, as `owner/name`
   * @param request.issue the row's number
   * @param request.since the time the comments must be made at or after
   * @param request.title the text the comments open with
   * @param request.run the runner the read is made with
   */
  editionCommentCountOf(request: { repo: string; issue: string; since: string; title: string; run: RowsRun }): number;
  /**
   * The bodies of the comments on row `number` of `repo`.
   * @param request the row to read
   * @param request.repo the repository, as `owner/name`
   * @param request.number the row's number
   * @param request.run the runner the read is made with
   */
  commentBodiesOfIssue(request: { repo: string; number: string | number; run: RowsRun }): string[];
  /**
   * The newest `limit` runs of a workflow with the JSON fields `fields` names.
   * @param request the runs to read
   * @param request.repo the repository, as `owner/name`
   * @param request.workflow the workflow's file name
   * @param request.fields the JSON fields to list
   * @param request.limit how many runs to read at most
   * @param request.run the runner the read is made with
   */
  workflowRunListOf(request: { repo: string; workflow: string; fields: string; limit: number; run: RowsRun }): ListedRun[];
  /**
   * When a workflow was first registered, or `null` when GitHub gave none.
   * @param request the workflow to read
   * @param request.repo the repository, as `owner/name`
   * @param request.workflow the workflow's file name
   * @param request.run the runner the read is made with
   */
  workflowCreatedAtOf(request: { repo: string; workflow: string; run: RowsRun }): string | null;
  /**
   * One page of the project's items, from the cursor or the first, as the text GitHub answered. The failed process's stdout carries GraphQL's own error.
   * @param request the page to read
   * @param request.owner the owner of the project
   * @param request.number the project's number
   * @param request.cursor the cursor the page begins after, or `null` for the first page
   * @param request.run the runner the read is made with
   */
  boardItemsPageOf(request: { owner: string; number: number; cursor: string | null; run: RowsRun }): string;
  /**
   * One issue's item on the project, and the project itself, as the text GitHub answered.
   * @param request the issue to read
   * @param request.owner the owner of the project
   * @param request.repo the repository, as `owner/name`
   * @param request.project the project's number
   * @param request.issue the issue's number
   * @param request.run the runner the read is made with
   */
  touchedItemTextOf(request: { owner: string; repo: string; project: number; issue: number; run: RowsRun }): string;
  /**
   * The `Roadmap` facts of the rows `numbers`, ONE aliased request: the response's `data.repository`, an object keyed `r<number>`. THROWS also when it has no repository.
   * @param request the rows to read
   * @param request.repo the repository, as `owner/name`
   * @param request.numbers the numbers of the rows to read
   * @param request.run the runner the read is made with
   */
  roadmapFactsOf(request: { repo: string; numbers: readonly number[]; run: RowsRun }): Record<string, RoadmapNode>;
  /**
   * The login that posted comment `id` of `repo`.
   * @param request the comment to read
   * @param request.repo the repository, as `owner/name`
   * @param request.id the comment's id
   * @param request.run the runner the read is made with
   */
  commentAuthorOf(request: { repo: string; id: string; run: RowsRun }): string;
  /**
   * The ids of the comments of row `row` since `since` that open with `heading`, one per line.
   * @param request the comments to read
   * @param request.repo the repository, as `owner/name`
   * @param request.row the row's number
   * @param request.since the time the comments must be made at or after
   * @param request.heading the text the comments open with
   * @param request.run the runner the read is made with
   */
  headedCommentIdsText(request: { repo: string; row: string; since: string; heading: string; run: RowsRun }): string;
  /**
   * Every comment of `repo` since `since` by a login that starts with `loginPrefix`: `{ number, author: { login }, body, createdAt, url }`.
   * @param request the comments to read
   * @param request.repo the repository, as `owner/name`
   * @param request.since the time the comments must be made at or after
   * @param request.loginPrefix the text the commenter's login starts with
   * @param request.run the runner the read is made with
   */
  orgCommentsSinceOf(request: { repo: string; since: string; loginPrefix: string; run: RowsRun }): OrgComment[];
  /**
   * Every issue of `repo` (pull requests left out) updated since `since`: `{ number, state, author, createdAt, text }`, the text being the title and the body.
   * @param request the issues to read
   * @param request.repo the repository, as `owner/name`
   * @param request.since the time the issues must be updated at or after
   * @param request.run the runner the read is made with
   */
  issuesSinceOf(request: { repo: string; since: string; run: RowsRun }): IssueSince[];
  /**
   * The `labeled` events of row `number`: `{ number, label, actor, createdAt }`.
   * @param request the row to read
   * @param request.repo the repository, as `owner/name`
   * @param request.number the row's number
   * @param request.run the runner the read is made with
   */
  labeledEventsOfRow(request: { repo: string; number: number; run: RowsRun }): LabeledEventRecord[];
}
