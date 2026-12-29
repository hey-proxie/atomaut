/**
 * What the code host's row reads answer: rows, pull requests, runs, comments, releases, milestones and Discussions, each naming the fields core reads. A field a read does not ask for, or that the
 * host did not say, is absent, so a field is required only where every answer of its operation carries it. A field in a `Partial<{ ... | null }>` can be either: left out where it was not asked for or not
 * said, and null where the host answers that there is none.
 */

/** A label as a read names it. */
export type NamedLabel = { name: string };

/** A comment of a row, as the reads of a row's comments answer it. */
export type RowCommentRead = { id?: number | string; body?: string; createdAt?: string; authorAssociation?: string; url?: string } & Partial<{ author: { login?: string } | null }>;

/** A pull request that closes a row, as a row's `closedByPullRequestsReferences` names it. */
export type ClosingReferenceNode = { number: number; state?: string; headRefName?: string; title?: string; repository?: { name?: string; nameWithOwner?: string; owner?: { login?: string } } };

/** A file a pull request changes. */
export type ChangedFileNode = { path: string; additions?: number; deletions?: number };

/** The scalar fields a row or pull request read can ask for. */
export type SelectedFields = {
  number: number;
  title?: string;
  body?: string;
  state?: string;
  url?: string;
  createdAt?: string;
  updatedAt?: string;
  baseRefName?: string;
  headRefName?: string;
  isDraft?: boolean;
} & Partial<{ closedAt: string | null; mergedAt: string | null; author: { login?: string } | null; mergeCommit: { oid?: string } | null }>;

/** One row or pull request as a read that takes a GraphQL selection answers it: a connection is `{ nodes }`, and only what the selection asked for is there. */
export type SelectedRow = SelectedFields & {
  labels?: { totalCount?: number; nodes: NamedLabel[] };
  comments?: { nodes: RowCommentRead[] };
  blockedBy?: { totalCount?: number; nodes: { number: number; state?: string }[] };
  closedByPullRequestsReferences?: { nodes: ClosingReferenceNode[] };
  files?: { nodes: ChangedFileNode[] };
};

/** One row or pull request in the shape `gh <kind> list --json` gives: a connection is its list, and only the fields asked for are there. */
export type ListedRow = SelectedFields & {
  labels?: NamedLabel[];
  comments?: RowCommentRead[];
  blockedBy?: { totalCount?: number; nodes: { number: number; state?: string }[] };
  closedByPullRequestsReferences?: ClosingReferenceNode[];
  files?: ChangedFileNode[];
} & Partial<{ stateReason: string | null }>;

/** One page of a window read: its rows as selected, and where the next page starts. */
export type Page = { nodes: SelectedRow[]; hasNextPage: boolean; endCursor: string | null; };

/** A run of a workflow as `gh run list --json` states it, with the fields asked for. */
export type ListedRun = { createdAt?: string; event?: string; status?: string; conclusion?: string; headSha?: string; databaseId?: number };

/** A run of a workflow as GitHub's REST runs listing carries it. */
export type WorkflowRun = { id: number; name?: string; event?: string; status: string; conclusion: string | null; head_sha: string; head_branch?: string; created_at: string; updated_at?: string; run_started_at?: string; html_url: string; run_attempt?: number };

/** A run of the release workflow on `main`. */
export type ReleaseRun = { id: number; event: string; status: string; conclusion: string | null; sha: string; createdAt: string; updatedAt: string; url: string };

/** A job of a release run: the `named` shape carries `conclusion`, the `failed` shape `id` and the names of the failed `steps`. */
export type ReleaseJob = { name: string; id?: number; steps?: string[] } & Partial<{ conclusion: string | null }>;

/** A release as GitHub's REST list states it, drafts included. */
export type ReleaseRecord = { tag_name: string; draft?: boolean; published_at?: string } & Partial<{ body: string | null }>;

/** One page of a comparison of two refs: the status, and commits that the base lacks. */
export type ComparisonPage = { status: string; commits: { sha: string }[] };

/** An open row with its number and labels. */
export type LabelledRowBrief = { number: number; labels: NamedLabel[] };

/** An open pull request with what names the rows it closes: its body, branch and labels. */
export type NamingPull = { number: number; body: string; headRefName: string; labels: NamedLabel[] };

/** An issue of the board's paged listing. */
export type BoardIssueNode = {
  number: number;
  title: string;
  state: string;
  createdAt: string;
  closedAt: string | null;
  url: string;
  labels: { totalCount: number; nodes: NamedLabel[] };
} & Partial<{ milestone: { number?: number; title: string } | null }>;

/** GraphQL's answer to one page of the repository's issues. The caller checks its shape. */
export type IssuePageAnswer = { data: { repository: { issues: { totalCount: number; pageInfo: { hasNextPage: boolean; endCursor: string | null }; nodes: BoardIssueNode[] } } } };

/** A milestone as GitHub's REST list states it. */
export type MilestoneRecord = { number?: number; title: string; open_issues?: number; closed_issues?: number } & Partial<{ description: string | null; due_on: string | null }>;

/** The repository's id and its Discussion categories. */
export type DiscussionCategoriesAnswer = { repository: { id: string; discussionCategories: { nodes: { id: string; slug: string }[] } } };

/** The newest Discussions of a category. */
export type DiscussionEditionsAnswer = { repository: { discussions: { nodes: { id: string; title: string; url: string }[] } } };

/** The answer of creating a Discussion. */
export type CreatedDiscussionAnswer = { createDiscussion: { discussion: { url: string } } };

/** The `Roadmap` facts of a row: its project items, and its parent's. */
export type RoadmapNode = {
  number: number;
  repository: { nameWithOwner: string };
  projectItems: { totalCount: number; nodes: { project: { number: number; owner: { login: string } }; value: { name?: string; text?: string } | null }[] };
} & Partial<{ parent: RoadmapNode | null }>;

/** A comment of the organisation's accounts, with the row it is on. */
export type OrgComment = { number: number; author: { login: string | undefined }; body: string; createdAt: string; url: string };

/** An issue updated since a time: its author, and its title and body as one `text`. */
export type IssueSince = { number: number; state: string; author: string; createdAt: string; text: string };

/** A `labeled` event of a row. */
export type LabeledEventRecord = { number: number; label: string; actor: string | null; createdAt: string };

/** A project item of a row, as the membership read carries it. */
export type BoardMembershipItem = { id?: string; project?: { number?: number; owner?: { login?: string } } } & Partial<{ fieldValueByName: Partial<{ name: string | null }> | null }>;

/** The fields of a pull request that `gh pr view --json` can be asked for. */
export type PullViewFields = {
  number?: number;
  url?: string;
  title?: string;
  body?: string;
  state?: string;
  updatedAt?: string;
  headRefName?: string;
  headRefOid?: string;
  baseRefName?: string;
  isDraft?: boolean;
  isCrossRepository?: boolean;
  labels?: NamedLabel[];
  comments?: RowCommentRead[];
  mergeStateStatus?: string;
  statusCheckRollup?: RollupCheck[];
  autoMergeRequest?: unknown;
  files?: ChangedFileNode[];
} & Partial<{ mergedAt: string | null; author: { login?: string } | null; reviewDecision: string | null }>;

/** One check of a pull request's rollup: a check run by its `name`, a commit status by its `context`. */
export type RollupCheck = {
  __typename?: string;
  name?: string;
  context?: string;
  status?: string;
  state?: string;
  startedAt?: string;
  targetUrl?: string;
  workflowName?: string;
} & Partial<{ conclusion: string | null; completedAt: string | null; detailsUrl: string | null }>;

/** A pull request of the newest listed against `main`, with what decides whether it is stalled. */
export type MainPullRollup = { number: number; headRefOid: string; autoMergeRequest: { enabledAt: string } | null; statusCheckRollup: MainRollupCheck[] | null; isDraft: boolean };

/** A check of {@link MainPullRollup} as `gh pr list` prints it: a check still running has an empty `conclusion`. */
export type MainRollupCheck = { name?: string; conclusion?: string; startedAt?: string; completedAt?: string; detailsUrl?: string };

/** An open pull request with its labels and check rollup. */
export type OpenPullChecks = { number: number; labels: NamedLabel[]; statusCheckRollup?: RollupCheck[] };

/** One annotation of a check run. */
export type CheckAnnotation = { annotation_level?: string; message?: string; title?: string; path?: string; start_line?: number };

/** A row a hold waits on, as `gh issue view` prints it: its body and comments carry the waits it declares. */
export type HeldTargetRow = { number?: number; state?: string; body?: string; labels?: NamedLabel[]; comments?: RowCommentRead[]; closedByPullRequestsReferences?: ClosingReferenceNode[] };

/** One event of a pull request's merge-queue timeline, as the ejection is read from it. */
export type QueueTimelineNode = { __typename: string; reason?: string; createdAt?: string };
