/**
 * The pull requests of several repositories that merged in a stretch of time, with their reviews and merge queue removals (contract 5.9, HEY-440). One GraphQL search a repository a page, and a query a page more for each list of a pull request the search cuts off.
 */
import type { MergedPull, MergedPullFollows, MergedPullRemoval, MergedPullsRepository, MergedPullsWindow } from "../../../../src/plugins/contracts/code-host-merged-pulls.types.ts";
import type { AsyncGh } from "../../index.types.ts";
import { presentedNodes } from "../present-pull.ts";
import { removalOf } from "../unqueued/removal.ts";
import { completed, selectionOf } from "./connections.ts";
import type { Connection, SearchData, SearchedNode } from "./merged-pulls.types.ts";

/** A search page, and the most results GitHub's search gives of one query: a stretch with more is not read whole. */
const PAGE = 100;
const SEARCH_MAX = 1000;

const REPOSITORY_NAME = /^[\w.-]+\/[\w.-]+$/;

/**
 * What a description quotes rather than says, and the inline code that may name its marks. A fence ends at a line of its own mark, as long or longer, and an HTML comment that opens its line at its close: each runs to the end when it has none.
 */
const FENCED_BY_BACKTICKS = /^[ \t]*(?<ticks>`{3,})[^`\n]*$(?:[\s\S]*?^[ \t]*\k<ticks>`*[ \t\r]*$|[\s\S]*)/;
const FENCED_BY_TILDES = /^[ \t]*(?<tildes>~{3,}).*$(?:[\s\S]*?^[ \t]*\k<tildes>~*[ \t\r]*$|[\s\S]*)/;
const COMMENTED = /<!--[\s\S]*?-->|^[ \t]*<!--[\s\S]*/;
const INLINE_CODE = /(?<code>(?<!`)(?<marks>`+)(?!`).*?(?<!`)\k<marks>(?!`))/;
const QUOTED = new RegExp([FENCED_BY_BACKTICKS, FENCED_BY_TILDES, COMMENTED, INLINE_CODE].map(({ source }) => source).join("|"), "gm");
/** The line GitHub's revert button writes, and the line a person or a worker writes on the fix of a defect. */
const REVERTS = /^Reverts ([\w.-]+\/[\w.-]+)#(\d+)[ \t\r]*$/gm;
const CAUSED_BY = /^Caused-by:[ \t]*<?(https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/pull\/\d+|[A-Z][A-Z0-9]*-\d+)>?[ \t\r]*$/gm;

/** The lists of a pull request that are read whole. A first review or an approval found in what the search gave is the one; every removal is needed. */
const CONNECTIONS: readonly Connection[] = [
  { name: "reviews", field: "reviews", size: 20, filter: "", selection: "state submittedAt author { login }", isBackward: false, isEnough: (pull) => firstReviewOf(pull) !== null },
  { name: "approvals", field: "reviews", size: 30, filter: ", states: APPROVED", selection: "submittedAt", isBackward: true, isEnough: (pull) => approvalOf(pull) !== null },
  { name: "timelineItems", field: "timelineItems", size: 30, filter: ", itemTypes: [REMOVED_FROM_MERGE_QUEUE_EVENT]", selection: "... on RemovedFromMergeQueueEvent { createdAt reason actor { login } beforeCommit { oid } }", isBackward: true, isEnough: () => false },
];

/** The search answers nothing, with no error, for a repository the account cannot see, so the repository is asked for by name too, which GitHub refuses. */
const QUERY = `query($q: String!, $owner: String!, $name: String!, $after: String) { repository(owner: $owner, name: $name) { id } search(query: $q, type: ISSUE, first: ${PAGE}, after: $after) { issueCount pageInfo { hasNextPage endCursor } nodes { ... on PullRequest {
  id number url createdAt mergedAt body author { login }
  ${CONNECTIONS.map(selectionOf).join("\n  ")}
} } } }`;

/** `time` without its milliseconds, as GitHub's search takes it. PURE. */
const searchTime = (time: number): string => `${new Date(time).toISOString().slice(0, 19)}Z`;

/** The search of the pull requests of `repository` merged in `window`, `since` to `until`, whose end is not part of it. PURE. */
export const mergedSearch = (repository: string, window: MergedPullsWindow): string =>
  `repo:${repository} is:pr is:merged merged:${searchTime(Date.parse(window.since))}..${searchTime(Date.parse(window.until) - 1000)}`;

/**
 * Each of `repositories` with the pull requests merged in `window`, or `pulls: null` for one that could not be read whole.
 * @param repositories the repositories, each `owner/name`
 * @param window the stretch asked about
 * @param gh runs a `gh` call and resolves to its text
 */
export async function readMergedPulls(repositories: readonly string[], window: MergedPullsWindow, gh: AsyncGh): Promise<readonly MergedPullsRepository[]> {
  return Promise.all(repositories.map(async (repository) => ({ repository, pulls: await pullsOf(repository, window, gh) })));
}

async function pullsOf(repository: string, window: MergedPullsWindow, gh: AsyncGh): Promise<MergedPull[] | null> {
  return REPOSITORY_NAME.test(repository) ? readPulls(repository, window, gh) : null;
}

async function readPulls(repository: string, window: MergedPullsWindow, gh: AsyncGh): Promise<MergedPull[] | null> {
  try {
    const nodes = await pagesOf(variablesOf(repository, window), gh, null);
    return nodes === null ? null : await wholePulls(repository, nodes, gh);
  } catch {
    return null;
  }
}

/** What `repository` and `window` give the query. PURE. */
function variablesOf(repository: string, window: MergedPullsWindow): string[] {
  const slash = repository.indexOf("/");
  return ["-f", `q=${mergedSearch(repository, window)}`, "-f", `owner=${repository.slice(0, slash)}`, "-f", `name=${repository.slice(slash + 1)}`];
}

/** Every node of the search of `variables` from the cursor `after`, page by page through `gh`, or null for an answer with no repository or no search, or a search GitHub cuts short. */
async function pagesOf(variables: readonly string[], gh: AsyncGh, after: string | null): Promise<SearchedNode[] | null> {
  const cursor = after === null ? [] : ["-f", `after=${after}`];
  const data: SearchData | undefined = JSON.parse(await gh(["api", "graphql", "-f", `query=${QUERY}`, ...variables, ...cursor]))?.data;
  const search = data?.search;
  if (!data?.repository || !Array.isArray(search?.nodes) || search.issueCount > SEARCH_MAX) return null;
  if (search.pageInfo?.hasNextPage !== true) return search.nodes;
  const rest = await pagesOf(variables, gh, search.pageInfo.endCursor);
  return rest === null ? null : [...search.nodes, ...rest];
}

/** The pull requests of `repository` from the `nodes` of its search, each list of each read whole through `gh`, one pull request at a time. */
async function wholePulls(repository: string, nodes: readonly SearchedNode[], gh: AsyncGh): Promise<MergedPull[]> {
  const pulls: MergedPull[] = [];
  for (const node of nodes) pulls.push(mergedPullOf(repository, await wholeNode(node, gh)));
  return pulls;
}

async function wholeNode(node: SearchedNode, gh: AsyncGh): Promise<SearchedNode> {
  let whole = node;
  for (const connection of CONNECTIONS) whole = await completed(whole, connection, gh);
  return presentedEntries(whole);
}

/** `pull` with each entry of its lists presented, since a list holds reviews, approvals or removals, and each has its own fields. */
function presentedEntries(pull: SearchedNode): SearchedNode {
  const lists = CONNECTIONS.flatMap(({ name }) => (pull[name] === undefined ? [] : [[name, presentedNodes(pull[name])]]));
  return { ...pull, ...Object.fromEntries(lists) };
}

function mergedPullOf(repository: string, node: SearchedNode): MergedPull {
  return { url: node.url, repository, number: node.number, openedAt: node.createdAt, mergedAt: node.mergedAt, firstReviewAt: firstReviewOf(node), approvedAt: approvalOf(node), removals: removalsOf(node), follows: followsOf(node.body ?? "") };
}

/** What the description `body` says its pull request follows. PURE. */
function followsOf(body: string): MergedPullFollows {
  const said = body.replaceAll(QUOTED, (quoted, ...found) => (found.at(-1).code === undefined ? "" : quoted));
  return {
    reverts: said.matchAll(REVERTS).map(([, repository, number]) => `https://github.com/${repository}/pull/${number}`).toArray(),
    causedBy: said.matchAll(CAUSED_BY).map(([, cause]) => cause).toArray(),
  };
}

/** The first review of `node` that was submitted (a pending one has no time) and is not the author's own, or null. PURE. */
function firstReviewOf(node: SearchedNode): string | null {
  const reviews = node.reviews?.nodes ?? [];
  const first = reviews.find((review) => typeof review.submittedAt === "string" && review.author?.login !== node.author?.login);
  return first?.submittedAt ?? null;
}

/** The last approval of `node` submitted no later than its merge, or null. PURE. */
function approvalOf(node: SearchedNode): string | null {
  const approvals = node.approvals?.nodes ?? [];
  const before = approvals.filter(({ submittedAt }) => typeof submittedAt === "string" && Date.parse(submittedAt) <= Date.parse(node.mergedAt));
  return before.at(-1)?.submittedAt ?? null;
}

/** The removals of `node`, the merge itself left out. PURE. */
function removalsOf(node: SearchedNode): MergedPullRemoval[] {
  const events = node.timelineItems?.nodes ?? [];
  return events.flatMap((event) => {
    const removal = removalOf(event, { headMoved: false });
    return removal === null ? [] : { at: removal.at, reason: removal.reason, by: removal.by, groupCommit: event.beforeCommit?.oid ?? null };
  });
}
