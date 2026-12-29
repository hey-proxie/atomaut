import type { RowCommentRead } from "../../../../src/plugins/contracts/code-host-rows/answer-shapes.types.ts";
import type { RowsReadHelpers, RowsRun } from "../../../../src/plugins/contracts/code-host-rows/record-shapes.types.ts";
import type { LabelName } from "../index.types.ts";
import { presentedRows } from "../present-row.ts";
import { readUnlessRefused } from "../row-lifecycle/rows-by-label.ts";
import type { CommentedRowNode, CommentedRowsAnswer, CommentsQuery, IncidentItem, IncidentItemArguments, LabeledEventTimesArguments, NewestCommentsArguments, ReadAttempt, RecentlyClosedArguments, RecentlyClosedNode, RepositoryPageArguments, RowArguments, RowCommentActivity, RowForPromotion, RowLabelArguments, RowNumberArguments, RowStateAndNewestComment, RowTimelineEvent, TagExistsArguments, UnlabeledEvent, WaitRefRead } from "./gate-row-reads.types.ts";

/**
 * The repository a literal path names, or `gh`'s placeholder when the caller names none. `{owner}/{repo}` is `gh`'s own placeholder, which it resolves from the repository the call is aimed at.
 * @param repository the repository as `owner/name`, or empty when the caller names none
 */
const placeholderOr = (repository: string | undefined): string => (repository === undefined || repository === "" ? "{owner}/{repo}" : repository);

/**
 * The lines `gh api --jq` printed, one JSON object per line.
 * @param out what `gh api --jq` printed
 */
const jsonLines = <Line>(out: string): Line[] => out.split("\n").filter((line) => line.trim() !== "").map((line) => JSON.parse(line));

/**
 * The `unlabeled` events of a row, each with the label named and when: `issues/{n}/events`, the cheaper subset of the timeline. A refused read throws, never an empty list.
 * @param args the row and the `run` that reads GitHub
 * @param args.repo the repository as `owner/name`
 * @param args.number the row's number
 * @param args.run runs `gh` with an argument list and returns what it printed
 */
export function unlabeledEventsOf({ repo, number, run }: RowArguments): UnlabeledEvent[] {
  return jsonLines(run(["api", `repos/${repo}/issues/${number}/events`, "--paginate", "--jq",
    '.[] | select(.event == "unlabeled") | {name: .label.name, at: .created_at}']));
}

/**
 * When `label` was applied to a row (ISO times, in the order GitHub lists the events: oldest first). `repo` absent is `gh`'s own aim. A refused read throws, never an empty list.
 * @param args the row, the label and the `run` that reads GitHub
 * @param args.repo the repository as `owner/name`, or absent for the one the call is aimed at
 * @param args.number the row's number
 * @param args.label the label to look for
 * @param args.run runs `gh` with an argument list and returns what it printed
 */
export function labeledEventTimesOf({ repo, number, label, run }: LabeledEventTimesArguments): string[] {
  const out = run(["api", `repos/${placeholderOr(repo)}/issues/${number}/events`, "--paginate", "--jq",
    `.[] | select(.event == "labeled" and .label.name == "${label}") | .created_at`]);
  return out.split("\n").map((line) => line.trim()).filter((line) => line !== "");
}

/**
 * The login that applied `label` to a row LAST, or `null` when no event shows one (jq prints `null` for an event whose actor is gone: the newest labeller is then unknown, not an older one's). A refused read throws, never an empty list.
 * @param args the row, the label and the `run` that reads GitHub
 * @param args.number the row's number
 * @param args.label the label to look for
 * @param args.run runs `gh` with an argument list and returns what it printed
 */
export function newestLabellerOf({ number, label, run }: RowLabelArguments): string | null {
  const out = run(["api", `repos/{owner}/{repo}/issues/${number}/events`, "--paginate", "--jq",
    `.[] | select(.event == "labeled" and .label.name == "${label}") | .actor.login`]);
  const newest = out.split("\n").map((line) => line.trim()).findLast((line) => line !== "") ?? null;
  return newest === "null" ? null : newest;
}

/**
 * Each comment of a row as the chairman's check reads it: who wrote it, when, and the first 200 characters of what it said. A refused read throws, never an empty list.
 * @param args the row and the `run` that reads GitHub
 * @param args.number the row's number
 * @param args.run runs `gh` with an argument list and returns what it printed
 */
export function commentActivityOf({ number, run }: RowNumberArguments): RowCommentActivity[] {
  return jsonLines(run(["api", `repos/{owner}/{repo}/issues/${number}/comments`, "--paginate", "--jq",
    ".[] | {author: (.user.login // \"\"), at: .created_at, body: ((.body // \"\") | .[0:200])}"]));
}

/**
 * A row's own `labeled`, `unlabeled` and `commented` timeline events, projected to what the answer checks read -- never the whole payload, which on a long-lived row carries every review, commit and
 * cross-reference too. `actor` is the account that wrote the event and `id` a comment's own id. A refused read throws, never an empty list.
 * @param args the row and the `run` that reads GitHub
 * @param args.repo the repository as `owner/name`
 * @param args.number the row's number
 * @param args.run runs `gh` with an argument list and returns what it printed
 */
export function rowTimelineOf({ repo, number, run }: RowArguments): RowTimelineEvent[] {
  return jsonLines(run(["api", `repos/${repo}/issues/${number}/timeline`, "--paginate", "--jq",
    '.[] | select(.event == "labeled" or .event == "unlabeled" or .event == "commented") | '
    + '{event: .event, label: {name: .label.name}, actor: .actor.login, id: .id, created_at: .created_at}']));
}

/**
 * The state of an item a wait names. `repo` absent is the repository the call is aimed at. A refused read throws, never an empty list.
 * @param args the item and the `run` that reads GitHub
 * @param args.repo the repository as `owner/name`, or absent for the one the call is aimed at
 * @param args.number the item's number
 * @param args.run runs `gh` with an argument list and returns what it printed
 */
export function waitRefOf({ repo, number, run }: RowArguments): WaitRefRead {
  return JSON.parse(run(["api", `repos/${repo}/issues/${number}`, "--jq",
    "{state, closed_at, updated_at, merged_at: .pull_request.merged_at, labels: [.labels[].name]}"]));
}

/**
 * An incident item `ref` (`#889` or `owner/repo#889`) names: whether it is open, its labels and its body. THROWS when it cannot be read: closed and unreadable are different answers.
 * @param args the reference and the `run` that reads GitHub
 * @param args.ref the item's reference, `#n` or `owner/repo#n`
 * @param args.run runs `gh` with an argument list and returns what it printed
 */
export function incidentItemOf({ ref, run }: IncidentItemArguments): IncidentItem {
  const [repository, number] = ref.split("#", 2);
  const item = JSON.parse(run(["api", `repos/${placeholderOr(repository)}/issues/${number}`, "--jq", "{state, body, labels: [.labels[].name]}"]));
  return { open: item?.state === "open", labels: Array.isArray(item?.labels) ? item.labels.map(String) : [], body: String(item?.body ?? "") };
}

/**
 * A row's body, read when the list the gate holds did not carry it. A refused read throws, never an empty list.
 * @param args the row and the `run` that reads GitHub
 * @param args.number the row's number
 * @param args.run runs `gh` with an argument list and returns what it printed
 */
export function rowBodyOf({ number, run }: RowNumberArguments): string {
  return String(JSON.parse(run(["api", `repos/{owner}/{repo}/issues/${number}`, "--jq", "{body}"]))?.body ?? "");
}

/**
 * What the board-truth guard needs of a row, read where the label is written: its state and its NEWEST comment (by anyone), in two REST calls (the issue, then the comments page holding the last one). `null` is a
 * row that could not be read whole, which is unknown and never "open with a question".
 * @param args the row and the `run` that reads GitHub
 * @param args.repo the repository as `owner/name`
 * @param args.number the row's number
 * @param args.run runs `gh` with an argument list and returns what it printed
 */
export function rowStateAndNewestComment({ repo, number, run }: RowArguments): RowStateAndNewestComment | null {
  return orNull(() => stateAndNewestCommentOf({ repo, number, run }));
}

/**
 * The state of row `number` of `repo` and its newest comment, read by `run`: `null` for a row whose answers are not whole. THROWS when `run` is refused or an answer is not JSON.
 * @param args the row and the `run` that reads GitHub
 * @param args.repo the repository as `owner/name`
 * @param args.number the row's number
 * @param args.run runs `gh` with an argument list and returns what it printed
 */
function stateAndNewestCommentOf({ repo, number, run }: RowArguments): RowStateAndNewestComment | null {
  const { state, comments } = JSON.parse(run(["api", `repos/${repo}/issues/${number}`, "--jq", "{state: .state, comments: .comments}"]));
  if (typeof state !== "string" || !Number.isSafeInteger(comments)) return null;
  if (comments === 0) return { state, lastComment: null };
  const page = JSON.parse(run(["api", `repos/${repo}/issues/${number}/comments?per_page=1&page=${comments}`, "--jq", ".[0] | {body: .body, createdAt: .created_at}"]));
  return typeof page?.body === "string" ? { state, lastComment: { body: page.body, createdAt: page.createdAt } } : null;
}

/**
 * The facts a `Ready-when-unblocked` promotion decides on. THROWS when the read is refused.
 * @param args the row and the `run` that reads GitHub
 * @param args.repo the repository as `owner/name`
 * @param args.number the row's number
 * @param args.run runs `gh` with an argument list and returns what it printed
 */
export function rowForPromotion({ repo, number, run }: RowArguments): RowForPromotion {
  const read = JSON.parse(run(["issue", "view", String(number), "--repo", repo, "--json", "labels,state,body,blockedBy"]));
  return { labels: (read.labels ?? []).map((label: LabelName) => String(label.name)), state: String(read.state), body: String(read.body ?? ""), blockedBy: read.blockedBy ?? {} };
}

/**
 * One page of the tracker's issue events, newest first, projected to what the milestone clock reads. Answers GitHub's own parse; the gate refuses what is not a list. A refused read throws.
 * @param args the repository, the page and the `run` that reads GitHub
 * @param args.repo the repository as `owner/name`
 * @param args.page the page number, from 1
 * @param args.pageSize how many events a page holds
 * @param args.run runs `gh` with an argument list and returns what it printed
 */
export function issueEventsPage({ repo, page, pageSize, run }: RepositoryPageArguments): unknown {
  return JSON.parse(run(["api", `repos/${repo}/issues/events?per_page=${pageSize}&page=${page}`, "--jq",
    "[.[] | {at: .created_at, event: .event, label: (.label.name // \"\"), milestone: (.issue.milestone.number // 0), pr: (.issue.pull_request != null)}]"]));
}

/**
 * One page of `repo`'s closed pull requests, most recently updated first, with when each was last updated and closed and its body. A refused read throws.
 * @param args the repository, the page and the `run` that reads GitHub
 * @param args.repo the repository as `owner/name`
 * @param args.page the page number, from 1
 * @param args.pageSize how many pull requests a page holds
 * @param args.run runs `gh` with an argument list and returns what it printed
 */
export function closedPullsPage({ repo, page, pageSize, run }: RepositoryPageArguments): unknown {
  return JSON.parse(run(["api", `repos/${repo}/pulls?state=closed&sort=updated&direction=desc&per_page=${pageSize}&page=${page}`, "--jq",
    "[.[] | {at: .updated_at, closedAt: .closed_at, body: (.body // \"\")}]"]));
}

/**
 * Whether tag `tag` exists on `repo`, or `null` when the read failed. `matching-refs` answers an empty list for an absent tag and matches by prefix, so the exact ref is compared.
 * @param args the repository, the tag and the `run` that reads GitHub
 * @param args.repo the repository as `owner/name`
 * @param args.tag the tag's name
 * @param args.run runs `gh` with an argument list and returns what it printed
 */
export function tagExistsOn({ repo, tag, run }: TagExistsArguments): boolean | null {
  try {
    const refs = JSON.parse(run(["api", `repos/${repo}/git/matching-refs/tags/${tag}`]));
    return Array.isArray(refs) ? refs.some((r) => r?.ref === `refs/tags/${tag}`) : null;
  } catch {
    return null;
  }
}

/**
 * The last `last` comments of each named row of `repo`, in ONE GraphQL call, or `null` when the call was refused or its answer is not whole (`errors` beside `data` is refused too; a row the answer does not carry is left out).
 * @param args the repository, the rows and the `run` that reads GitHub
 * @param args.repo the repository as `owner/name`
 * @param args.numbers the rows' numbers
 * @param args.last how many of each row's newest comments to read
 * @param args.run runs `gh` with an argument list and returns what it printed
 */
export function newestCommentsOf({ repo, numbers, last, run }: NewestCommentsArguments): Map<number, RowCommentRead[]> | null {
  const [owner, name] = repo.split("/", 2);
  const fields = numbers.map((n) => `r${n}: issue(number: ${Number(n)}) { number comments(last: ${last}) { nodes { id body createdAt author { login } } } }`);
  return orNull(() => commentsOfRepository(run, { owner, name, fields }));
}

/**
 * The comments the single GraphQL call for `fields` of repository `owner`/`name` answers, by row number; `null` for an answer that is not whole. THROWS when `run` is refused or the answer is not JSON.
 * @param run runs `gh` with an argument list and returns what it printed
 * @param query the repository and the rows to ask of
 * @param query.owner the repository's owner
 * @param query.name the repository's name
 * @param query.fields the GraphQL field that asks for each row's comments
 */
function commentsOfRepository(run: RowsRun, { owner, name, fields }: CommentsQuery): Map<number, RowCommentRead[]> | null {
  const parsed: CommentedRowsAnswer | null = JSON.parse(run(["api", "graphql", "-f", `query=query($owner: String!, $name: String!) { repository(owner: $owner, name: $name) { ${fields.join(" ")} } }`,
    "-F", `owner=${owner}`, "-F", `name=${name}`]));
  const repository = parsed?.errors ? null : parsed?.data?.repository;
  if (repository === null || typeof repository !== "object") return null;
  const read = Object.values(repository).filter((issue): issue is CommentedRowNode => Array.isArray(issue?.comments?.nodes));
  return new Map(read.map((issue) => [Number(issue.number), presentedRows(issue.comments?.nodes ?? [])]));
}

/**
 * What `attempt` returns, or `null` when it throws.
 * @param attempt the read to try
 */
function orNull<T>(attempt: ReadAttempt<T>): T | null {
  try {
    return attempt();
  } catch {
    return null;
  }
}

/**
 * The `limit` most recently UPDATED closed rows of the repository the call is aimed at: a connection orders by the field, newest first, where `issue list` ordered by creation.
 * @param args the limit and the `run` that reads GitHub
 * @param args.limit how many rows to read
 * @param args.run runs `gh` with an argument list and returns what it printed
 * @param pool the request pool the read is counted against
 */
export function recentlyClosedRowsOf({ limit, run }: RecentlyClosedArguments, pool: RowsReadHelpers["pool"]): RecentlyClosedNode[] | null {
  const query = "query($owner:String!,$name:String!,$first:Int!){repository(owner:$owner,name:$name){issues(states:CLOSED,first:$first,"
    + "orderBy:{field:UPDATED_AT,direction:DESC}){nodes{number closedAt updatedAt}}}}";
  const commandArguments = ["api", "graphql", "-f", `query=${query}`, "-F", "owner={owner}", "-F", "name={repo}", "-F", `first=${limit}`];
  const nodes = JSON.parse(readUnlessRefused({ what: `the ${limit} newest-updated CLOSED rows`, run, pool, read: () => run(commandArguments) }))?.data?.repository?.issues?.nodes;
  return Array.isArray(nodes) ? nodes : null;
}
