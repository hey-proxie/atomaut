/**
 * The lists of one pull request that a search page gives only part of: its reviews, its approvals and its merge queue removals. What a page left out is read from the pull request itself, a hundred at a time, so that none is cut off.
 */
import type { AsyncGh } from "../../index.types.ts";
import type { NodeConnection } from "../pull-node.types.ts";
import type { Connection, MergedEntryNode, PageAsk, SearchedNode } from "./merged-pulls.types.ts";

/** The most nodes GitHub gives of one list. */
const MOST = 100;

/** What the search asks of `connection`: its first page, or its last where it is read backwards. PURE. */
export function selectionOf(connection: Connection): string {
  const { name, field, size, isBackward } = connection;
  return `${name}: ${field}(${isBackward ? "last" : "first"}: ${size}${connection.filter}) ${pageShapeOf(connection)}`;
}

const pageShapeOf = ({ selection }: Connection): string => `{ pageInfo { hasNextPage endCursor hasPreviousPage startCursor } nodes { ${selection} } }`;

/**
 * `pull` with every node of `connection`, unless the nodes it has already answer. THROWS when a page cannot be read.
 * @param pull the pull request as the search gave it, with its `id`
 * @param connection the list to complete
 * @param gh runs a `gh` call and resolves to its text
 */
export async function completed(pull: SearchedNode, connection: Connection, gh: AsyncGh): Promise<SearchedNode> {
  if (connection.isEnough(pull)) return pull;
  const nodes = await nodesFrom({ connection, id: pull.id, gh }, pull[connection.name]);
  return { ...pull, [connection.name]: { nodes } };
}

/** The nodes of `page` and of every page of the list of `ask` beyond it, in the list's own order. */
async function nodesFrom(ask: PageAsk, page: NodeConnection<MergedEntryNode> | undefined): Promise<MergedEntryNode[]> {
  const nodes = page?.nodes ?? [];
  const { isBackward } = ask.connection;
  if (page?.pageInfo?.[isBackward ? "hasPreviousPage" : "hasNextPage"] !== true) return nodes;
  const beyond = await nodesFrom(ask, await pageAt(ask, String(page.pageInfo[isBackward ? "startCursor" : "endCursor"])));
  return isBackward ? [...beyond, ...nodes] : [...nodes, ...beyond];
}

/** The page beyond `cursor` of the `connection` of the pull request `id`, read through `gh`. */
async function pageAt({ connection, id, gh }: PageAsk, cursor: string): Promise<NodeConnection<MergedEntryNode>> {
  const { field, filter, isBackward } = connection;
  const from = isBackward ? `last: ${MOST}, before: $cursor` : `first: ${MOST}, after: $cursor`;
  const query = `query($id: ID!, $cursor: String!) { node(id: $id) { ... on PullRequest { page: ${field}(${from}${filter}) ${pageShapeOf(connection)} } } }`;
  const page = JSON.parse(await gh(["api", "graphql", "-f", `query=${query}`, "-f", `id=${id}`, "-f", `cursor=${cursor}`]))?.data?.node?.page;
  if (!Array.isArray(page?.nodes)) throw new TypeError(`GitHub gave no page of ${field}`);
  return page;
}
