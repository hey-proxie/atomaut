/** Each read takes the `run` its caller hands it, the board's own, behind its leak guard and buffer. */
import type { CreatedDiscussionAnswer, DiscussionCategoriesAnswer, DiscussionEditionsAnswer, IssuePageAnswer, IssueSince, LabeledEventRecord, ListedRow, ListedRun, MilestoneRecord, OrgComment, RoadmapNode } from "../../../src/plugins/contracts/code-host-rows/answer-shapes.types.ts";
import type { RowsRun } from "../../../src/plugins/contracts/code-host-rows/record-shapes.types.ts";
import { presentFields } from "../present-fields.ts";
import type { AllMilestonesArguments, BoardItemsPageArguments, CommentAuthorArguments, CommentBodiesOfIssueArguments, CreateDiscussionArguments, CreateDraftReleaseArguments, DiscussionCategoriesArguments, DiscussionEditionsArguments, DraftReleaseArguments, EditionCommentCountArguments, HeadedCommentIdsTextArguments, IssueCommentBody, IssuePageArguments, IssuesSinceArguments, LabeledEventsOfRowArguments, OrgCommentsSinceArguments, PullsListedInArguments, ReleaseDraftState, RoadmapFactsArguments, RowsListedInArguments, TouchedItemTextArguments, UpdateDiscussionArguments, UploadReleaseAssetArguments, WindowRowsTextArguments, WorkflowCreatedAtArguments, WorkflowRunListArguments } from "./board-rows.types.ts";
import { presentedRows } from "./present-row.ts";

const ISSUES_QUERY = "query($owner:String!,$name:String!,$after:String){repository(owner:$owner,name:$name){"
  + "issues(first:100,after:$after){totalCount pageInfo{hasNextPage endCursor} nodes{number title state createdAt closedAt url "
  + "labels(first:100){totalCount nodes{name}} milestone{number title description dueOn}}}}}";

/**
 * One page of the repository's issues, from `after` (a cursor) or the first. THROWS when the read is refused or is not JSON; the page's shape is the caller's to check.
 *
 * @param input the arguments of the read
 * @param input.repo the repository as `owner/name`
 * @param input.after the cursor to read from, or null for the first page
 * @param input.run the runner that asks gh for the answer
 */
export function issuePageOf({ repo, after, run }: IssuePageArguments): IssuePageAnswer {
  const [owner, name] = repo.split("/", 2);
  const arguments_ = ["api", "graphql", "-f", `query=${ISSUES_QUERY}`, "-f", `owner=${owner}`, "-f", `name=${name}`];
  if (after) arguments_.push("-f", `after=${after}`);
  return JSON.parse(run(arguments_));
}

/**
 * Every milestone of `repo`, open and closed. THROWS when the read is refused or is not JSON.
 *
 * @param input the arguments of the read
 * @param input.repo the repository as `owner/name`
 * @param input.run the runner that asks gh for the answer
 */
export function allMilestonesOf({ repo, run }: AllMilestonesArguments): MilestoneRecord[] {
  return JSON.parse(run(["api", `repos/${repo}/milestones?state=all`]));
}

const CATEGORIES = "query($owner:String!,$name:String!){ repository(owner:$owner,name:$name){ id "
  + "discussionCategories(first:50){ nodes{ id slug } } } }";
const EDITIONS = "query($owner:String!,$name:String!,$categoryId:ID!){ repository(owner:$owner,name:$name){ "
  + "discussions(first:100,categoryId:$categoryId,orderBy:{field:CREATED_AT,direction:DESC}){ "
  + "nodes{ id title url } } } }";
const CREATE = "mutation($repositoryId:ID!,$categoryId:ID!,$title:String!,$body:String!){ createDiscussion("
  + "input:{repositoryId:$repositoryId,categoryId:$categoryId,title:$title,body:$body}){ discussion{ url } } }";
const UPDATE = "mutation($discussionId:ID!,$body:String!){ "
  + "updateDiscussion(input:{discussionId:$discussionId,body:$body}){ discussion{ url } } }";

/**
 * The repository and its Discussion categories (id and slug of each).
 *
 * @param input the arguments of the read
 * @param input.owner the repository's owner
 * @param input.name the repository's name
 * @param input.run the runner that asks gh for the answer
 */
export function discussionCategoriesOf({ owner, name, run }: DiscussionCategoriesArguments): DiscussionCategoriesAnswer {
  return graphql(run, CATEGORIES, { owner, name });
}

/**
 * One GraphQL document and its variables, the response's `data`. THROWS on a refusal: a GraphQL error exits non-zero as well as a refused request, so a failed read is never an empty list of editions.
 *
 * @param run the runner that asks gh for the answer
 * @param query the GraphQL document
 * @param variables the document's variables, by name
 */
function graphql<Data>(run: RowsRun, query: string, variables: Record<string, string>): Data {
  const arguments_ = ["api", "graphql", "-f", `query=${query}`];
  for (const [key, value] of Object.entries(variables)) arguments_.push("-f", `${key}=${value}`);
  return JSON.parse(run(arguments_)).data;
}

/**
 * The newest hundred Discussions of a category (id, title, url of each).
 *
 * @param input the arguments of the read
 * @param input.owner the repository's owner
 * @param input.name the repository's name
 * @param input.categoryId the category's id
 * @param input.run the runner that asks gh for the answer
 */
export function discussionEditionsOf({ owner, name, categoryId, run }: DiscussionEditionsArguments): DiscussionEditionsAnswer {
  return graphql(run, EDITIONS, { owner, name, categoryId });
}

/**
 * Creates a Discussion; answers the response's `data` (`createDiscussion.discussion.url`).
 *
 * @param input the arguments of the write
 * @param input.repositoryId the repository's id
 * @param input.categoryId the category the Discussion is created in
 * @param input.title the Discussion's title
 * @param input.body the Discussion's body
 * @param input.run the runner that asks gh for the answer
 */
export function createDiscussion({ repositoryId, categoryId, title, body, run }: CreateDiscussionArguments): CreatedDiscussionAnswer {
  return graphql(run, CREATE, { repositoryId, categoryId, title, body });
}

/**
 * Replaces the body of a Discussion; answers the response's `data`.
 *
 * @param input the arguments of the write
 * @param input.discussionId the Discussion's id
 * @param input.body the new body
 * @param input.run the runner that asks gh for the answer
 */
export function updateDiscussion({ discussionId, body, run }: UpdateDiscussionArguments): unknown {
  return graphql(run, UPDATE, { discussionId, body });
}

/**
 * Whether the tag has a release, and if so whether it is a draft; `null` when there is none, or it cannot be read.
 *
 * @param input the arguments of the read
 * @param input.repo the repository as `owner/name`
 * @param input.tag the release's tag
 * @param input.run the runner that asks gh for the answer
 */
export function draftReleaseOf({ repo, tag, run }: DraftReleaseArguments): ReleaseDraftState | null {
  try {
    return JSON.parse(run(["release", "view", tag, "--repo", repo, "--json", "isDraft"]));
  } catch {
    return null;
  }
}

/**
 * Creates a DRAFT release for `tag` with `file` attached.
 *
 * @param input the arguments of the write
 * @param input.repo the repository as `owner/name`
 * @param input.tag the release's tag
 * @param input.file the file attached to the release
 * @param input.title the release's title
 * @param input.notes the release's notes
 * @param input.run the runner that asks gh for the answer
 */
export function createDraftRelease({ repo, tag, file, title, notes, run }: CreateDraftReleaseArguments): void {
  run(["release", "create", tag, file, "--repo", repo, "--draft", "--title", title, "--notes", notes]);
}

/**
 * Uploads `file` to the release of `tag`, replacing an asset of the same name.
 *
 * @param input the arguments of the write
 * @param input.repo the repository as `owner/name`
 * @param input.tag the release's tag
 * @param input.file the file to upload
 * @param input.run the runner that asks gh for the answer
 */
export function uploadReleaseAsset({ repo, tag, file, run }: UploadReleaseAssetArguments): void {
  run(["release", "upload", tag, file, "--repo", repo, "--clobber"]);
}

/**
 * The newest `limit` rows of `repo` in `state` with the JSON fields `fields` names. THROWS when the read is refused or is not JSON.
 *
 * @param input the arguments of the read
 * @param input.repo the repository as `owner/name`
 * @param input.state the state of the rows to list
 * @param input.limit how many rows to list at most
 * @param input.fields the JSON fields to ask for, comma-separated
 * @param input.run the runner that asks gh for the answer
 */
export function rowsListedIn({ repo, state, limit, fields, run }: RowsListedInArguments): ListedRow[] {
  const answered: ListedRow[] = JSON.parse(run(["issue", "list", "--repo", repo, "--state", state, "--limit", String(limit), "--json", fields]));
  return presentedRows(answered);
}

/**
 * The newest `limit` pull requests of `repo` in `state` with the JSON fields `fields` names. THROWS when the read is refused or is not JSON.
 *
 * @param input the arguments of the read
 * @param input.repo the repository as `owner/name`
 * @param input.state the state of the pull requests to list
 * @param input.limit how many pull requests to list at most
 * @param input.fields the JSON fields to ask for, comma-separated
 * @param input.run the runner that asks gh for the answer
 */
export function pullsListedIn({ repo, state, limit, fields, run }: PullsListedInArguments): ListedRow[] {
  const answered: ListedRow[] = JSON.parse(run(["pr", "list", "--repo", repo, "--state", state, "--limit", String(limit), "--json", fields]));
  return presentedRows(answered);
}

/**
 * Every issue of `repo` updated since `since`, one JSON object per line, pull requests (which carry a `pull_request` key) left out: paged REST, not capped. Everything filed or closed in the window was UPDATED in the
 * window, so this holds every such row.
 *
 * @param input the arguments of the read
 * @param input.repo the repository as `owner/name`
 * @param input.since the time the window starts at
 * @param input.run the runner that asks gh for the answer
 */
export function windowRowsTextOf({ repo, since, run }: WindowRowsTextArguments): string {
  return run(["api", "--paginate", `repos/${repo}/issues?state=all&since=${since}&per_page=100`, "--jq", ".[] | select(.pull_request == null) | { number, state: (.state | ascii_upcase), createdAt: .created_at, closedAt: .closed_at, labels: [.labels[] | { name }] }"]);
}

/**
 * How many comments of row `issue` since `since` open with the title `title`, summed over the pages. THROWS when the read is refused.
 *
 * @param input the arguments of the read
 * @param input.repo the repository as `owner/name`
 * @param input.issue the row's number
 * @param input.since the time the comments are read from
 * @param input.title the title the comments open with
 * @param input.run the runner that asks gh for the answer
 */
export function editionCommentCountOf({ repo, issue, since, title, run }: EditionCommentCountArguments): number {
  const counts = run(["api", "--paginate", `repos/${repo}/issues/${issue}/comments?since=${since}&per_page=100`, "--jq", `[.[] | select(.body | startswith(${JSON.stringify(title)}))] | length`]);
  return counts.split("\n").reduce((sum, count) => sum + Math.max(0, Number(count) || 0), 0);
}

/**
 * The bodies of the comments on row `number` of `repo`. THROWS when the read is refused or is not JSON.
 *
 * @param input the arguments of the read
 * @param input.repo the repository as `owner/name`
 * @param input.number the row's number
 * @param input.run the runner that asks gh for the answer
 */
export function commentBodiesOfIssue({ repo, number, run }: CommentBodiesOfIssueArguments): string[] {
  return JSON.parse(run(["issue", "view", String(number), "--repo", repo, "--json", "comments"])).comments.map((comment: IssueCommentBody) => comment.body);
}

/**
 * The newest `limit` runs of a workflow with the JSON fields `fields` names. THROWS when the read is refused or is not JSON.
 *
 * @param input the arguments of the read
 * @param input.repo the repository as `owner/name`
 * @param input.workflow the workflow's file name
 * @param input.fields the JSON fields to ask for, comma-separated
 * @param input.limit how many runs to list at most
 * @param input.run the runner that asks gh for the answer
 */
export function workflowRunListOf({ repo, workflow, fields, limit, run }: WorkflowRunListArguments): ListedRun[] {
  return JSON.parse(run(["run", "list", "--repo", repo, "--workflow", workflow, "--json", fields, "--limit", String(limit)]));
}

/**
 * When a workflow was first registered, or `null` when GitHub gave none. THROWS when the read is refused or is not JSON.
 *
 * @param input the arguments of the read
 * @param input.repo the repository as `owner/name`
 * @param input.workflow the workflow's file name
 * @param input.run the runner that asks gh for the answer
 */
export function workflowCreatedAtOf({ repo, workflow, run }: WorkflowCreatedAtArguments): string | null {
  return JSON.parse(run(["api", `repos/${repo}/actions/workflows/${workflow}`])).created_at ?? null;
}

const ITEMS_QUERY = `
  query($owner: String!, $number: Int!, $cursor: String) {
    organization(login: $owner) {
      projectV2(number: $number) {
        # #1996: THE LIVE VOCABULARY, IN THE QUERY THAT WAS ALREADY BEING SENT -- so the drift check
        # below costs no extra call and cannot be skipped for budget. Nothing read the option list until
        # this row, which is how the board came to offer no "Done" at all while the code wrote it on
        # every close.
        #
        # CHECKED AGAINST #747's WARNING rather than assumed past it: that header is about a CONNECTION
        # nested inside items(first: 100) being narrowed to a shared budget without saying so. This is a
        # single node with a plain list, not a connection, and it sits beside items rather than inside
        # it -- but the empirical check is the one that counts, and it is free: readyRowsMissingStatus
        # refuses the whole snapshot if any open ready row comes back without a Status, and a full run
        # against the live board after this landed did not refuse.
        field(name: "Status") {
          ... on ProjectV2SingleSelectField { options { name } }
        }
        items(first: 100, after: $cursor) {
          pageInfo { hasNextPage endCursor }
          nodes {
            id
            content { ... on Issue { number title state } }
            fieldValues(first: 20) {
              nodes {
                ... on ProjectV2ItemFieldSingleSelectValue {
                  name
                  field { ... on ProjectV2FieldCommon { name } }
                }
              }
            }
          }
        }
      }
    }
  }
`;

/**
 * #1275: ONE ISSUE'S ITEM ON THIS PROJECT, AND THE PROJECT ITSELF, IN ONE REQUEST.
 *
 * `user.projectV2` is asked for although only its presence is read. CI's token cannot read the user-owned
 * Project (#546), and the close path classifies that refusal by GraphQL's own
 * `NOT_FOUND (organization.projectV2): Could not resolve to a ProjectV2 with the number N` (`settle-closed-status.ts`'s
 * `refusalCause`). Measured live 2026-09-13 with project 999: exit 1, `data.organization.projectV2: null`, and exactly
 * that error, while `repository.issue` still answered. What a token that cannot see the Project gets back for
 * `projectItems` ALONE is not measured -- this host's token can read it -- so the Project is named in the request,
 * where its refusal is already classified, rather than inferred from an item list.
 *
 * `totalCount` is asked for so a list shorter than its own count refuses rather than reads as "not on the board".
 */
const TOUCHED_ITEM_QUERY = `
  query($owner: String!, $name: String!, $project: Int!, $issue: Int!) {
    organization(login: $owner) { projectV2(number: $project) { id } }
    repository(owner: $owner, name: $name) {
      issue(number: $issue) {
        number title state
        projectItems(first: 10) {
          totalCount
          nodes {
            id
            project { number }
            fieldValueByName(name: "Status") { ... on ProjectV2ItemFieldSingleSelectValue { name } }
          }
        }
      }
    }
  }
`;

/**
 * One page of the project's items, from `cursor` or the first, as the text GitHub answered. THROWS when the read is refused; the failed process's stdout carries GraphQL's own error.
 *
 * @param input the arguments of the read
 * @param input.owner the project's owner
 * @param input.number the project's number
 * @param input.cursor the cursor to read from, or null for the first page
 * @param input.run the runner that asks gh for the answer
 */
export function boardItemsPageOf({ owner, number, cursor, run }: BoardItemsPageArguments): string {
  const arguments_ = ["api", "graphql", "-f", `query=${ITEMS_QUERY}`, "-f", `owner=${owner}`, "-F", `number=${number}`];
  if (cursor) arguments_.push("-f", `cursor=${cursor}`);
  return run(arguments_);
}

/**
 * One issue's item on the project, and the project itself, in one request, as the text GitHub answered. THROWS when the read is refused.
 *
 * @param input the arguments of the read
 * @param input.owner the owner of the project and the repository
 * @param input.repo the repository as `owner/name`
 * @param input.project the project's number
 * @param input.issue the issue's number
 * @param input.run the runner that asks gh for the answer
 */
export function touchedItemTextOf({ owner, repo, project, issue, run }: TouchedItemTextArguments): string {
  return run(["api", "graphql", "-f", `query=${TOUCHED_ITEM_QUERY}`, "-f", `owner=${owner}`, "-f", `name=${repo.split("/", 2)[1]}`, "-F", `project=${project}`, "-F", `issue=${issue}`]);
}

const ROADMAP_FIELD = "Roadmap";
const ROADMAP_ITEMS_ASKED = 20;
const ROADMAP_ISSUE_FIELDS = `number repository { nameWithOwner } projectItems(first: ${ROADMAP_ITEMS_ASKED}) { totalCount nodes {
  project { number owner { ... on Organization { login } ... on User { login } } }
  value: fieldValueByName(name: "${ROADMAP_FIELD}") { ... on ProjectV2ItemFieldSingleSelectValue { name } ... on ProjectV2ItemFieldTextValue { text } } } }`;

/**
 * The `Roadmap` facts of the rows `numbers` in ONE aliased request: each row's project items and its parent's and grandparent's. Answers the response's `data.repository`, an object keyed `r<number>`. THROWS when the read
 * is refused, is not JSON, or has no repository in it.
 *
 * @param input the arguments of the read
 * @param input.repo the repository as `owner/name`
 * @param input.numbers the numbers of the rows to read
 * @param input.run the runner that asks gh for the answer
 */
export function roadmapFactsOf({ repo, numbers, run }: RoadmapFactsArguments): Record<string, RoadmapNode> {
  const [owner, name] = repo.split("/", 2);
  const aliases = numbers.map((number) => `r${number}: issue(number: ${number}) { ...F parent { ...F parent { ...F } } }`).join("\n");
  const query = `fragment F on Issue { ${ROADMAP_ISSUE_FIELDS} }\nquery($owner: String!, $name: String!) { repository(owner: $owner, name: $name) {\n${aliases}\n} }`;
  const answer = JSON.parse(run(["api", "graphql", "-f", `query=${query}`, "-f", `owner=${owner}`, "-f", `name=${name}`]))?.data?.repository;
  if (typeof answer !== "object" || answer === null || Array.isArray(answer)) throw new Error("roadmap read: no repository in the answer");
  return Object.fromEntries(Object.entries<RoadmapNode>(answer).map(([alias, node]) => [alias, presentedRoadmapNode(node)]));
}

/** `node` and each parent it names, presented: a row under nothing names no parent. */
function presentedRoadmapNode(node: RoadmapNode): RoadmapNode {
  const presented = presentFields<RoadmapNode>(node);
  return presented?.parent === undefined ? presented : { ...presented, parent: presentedRoadmapNode(presented.parent) };
}

/**
 * The login that posted comment `id` of `repo`.
 *
 * @param input the arguments of the read
 * @param input.repo the repository as `owner/name`
 * @param input.id the comment's id
 * @param input.run the runner that asks gh for the answer
 */
export function commentAuthorOf({ repo, id, run }: CommentAuthorArguments): string {
  return run(["api", `repos/${repo}/issues/comments/${id}`, "--jq", ".user.login"]).trim();
}

/**
 * The ids of the comments of row `row` since `since` that open with `heading`, one per line. THROWS when the read is refused.
 *
 * @param input the arguments of the read
 * @param input.repo the repository as `owner/name`
 * @param input.row the row's number
 * @param input.since the time the comments are read from
 * @param input.heading the text the comments open with
 * @param input.run the runner that asks gh for the answer
 */
export function headedCommentIdsText({ repo, row, since, heading, run }: HeadedCommentIdsTextArguments): string {
  return run(["api", "--paginate", `repos/${repo}/issues/${row}/comments?per_page=100&since=${since}`, "--jq", `.[] | select(.body | startswith("${heading}")) | .id`]);
}

/**
 * Every comment of `repo` since `since` by a login that starts with `loginPrefix`, as `{ number, author: { login }, body, createdAt, url }`: paged REST on the core pool.
 *
 * @param input the arguments of the read
 * @param input.repo the repository as `owner/name`
 * @param input.since the time the comments are read from
 * @param input.loginPrefix the start of the commenting login
 * @param input.run the runner that asks gh for the answer
 */
export function orgCommentsSinceOf({ repo, since, loginPrefix, run }: OrgCommentsSinceArguments): OrgComment[] {
  return jsonLines(run(["api", "--paginate", `repos/${repo}/issues/comments?since=${since}&per_page=100`, "--jq", `.[] | select(.user.login | startswith(${JSON.stringify(loginPrefix)}))
      | {number: (.issue_url | split("/") | last | tonumber), author: {login: .user.login}, body: .body, createdAt: .created_at, url: .html_url}`]));
}

/**
 * Parses the one-JSON-object-per-line output `--paginate` prints for a `--jq` that emits objects.
 *
 * @param text the output to parse
 */
function jsonLines<Line>(text: string): Line[] {
  return text.split("\n").filter((line) => line.trim() !== "").map((line) => JSON.parse(line));
}

/**
 * Every issue of `repo` (pull requests left out) updated since `since`, as `{ number, state, author, createdAt, text }` with the title and body as one text.
 *
 * @param input the arguments of the read
 * @param input.repo the repository as `owner/name`
 * @param input.since the time the issues are read from
 * @param input.run the runner that asks gh for the answer
 */
export function issuesSinceOf({ repo, since, run }: IssuesSinceArguments): IssueSince[] {
  return jsonLines(run(["api", "--paginate", `repos/${repo}/issues?state=all&since=${since}&per_page=100`, "--jq", String.raw`.[] | select(.pull_request | not) | {number: .number, state: .state, author: .user.login, createdAt: .created_at, text: (.title + "\n" + (.body // ""))}`]));
}

/**
 * The `labeled` events of row `number`, as `{ number, label, actor, createdAt }`.
 *
 * @param input the arguments of the read
 * @param input.repo the repository as `owner/name`
 * @param input.number the row's number
 * @param input.run the runner that asks gh for the answer
 */
export function labeledEventsOfRow({ repo, number, run }: LabeledEventsOfRowArguments): LabeledEventRecord[] {
  return jsonLines(run(["api", "--paginate", `repos/${repo}/issues/${number}/events?per_page=100`, "--jq", `.[] | select(.event == "labeled") | {number: ${number}, label: .label.name, actor: .actor.login, createdAt: .created_at}`]));
}

/** The operations of this group. */
export const boardRows = {
  issuePageOf, allMilestonesOf, discussionCategoriesOf, discussionEditionsOf, createDiscussion, updateDiscussion, draftReleaseOf, createDraftRelease, uploadReleaseAsset, rowsListedIn, pullsListedIn, windowRowsTextOf,
  editionCommentCountOf, commentBodiesOfIssue, workflowRunListOf, workflowCreatedAtOf, boardItemsPageOf, touchedItemTextOf, roadmapFactsOf, commentAuthorOf, headedCommentIdsText, orgCommentsSinceOf, issuesSinceOf, labeledEventsOfRow,
};
