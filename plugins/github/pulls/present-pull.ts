/**
 * The nodes of a pull request whose fields differ from one answer to the next, each passed once through `presentFields`, so that a field GitHub gives as `null` is one that is left out.
 */
import { presentFields } from "../present-fields.ts";
import type { CheckContextNode, NodeConnection, TimelineNode } from "./pull-node.types.ts";
import type { PullNode } from "./pull-snapshot.types.ts";

/**
 * `node` with the events of its timelines and the checks of its head's rollup presented. A list the answer does not carry stays absent.
 * @param node the pull request, as GitHub answered it
 */
export const presentedPull = (node: PullNode): PullNode => ({
  ...node,
  ...(node.timelineItems !== undefined && { timelineItems: presentedNodes<TimelineNode>(node.timelineItems) }),
  ...(node.holdEvents !== undefined && { holdEvents: presentedNodes<TimelineNode>(node.holdEvents) }),
  ...(node.commits !== undefined && { commits: presentedChecks(node.commits) }),
});

/**
 * `connection` with each of its nodes presented, and what it says of its pages; one that carries no list is answered as it is.
 * @param connection the list as GitHub answered it
 */
export function presentedNodes<Node>(connection: NodeConnection<Node>): NodeConnection<Node> {
  const { nodes, pageInfo } = connection ?? {};
  if (!Array.isArray(nodes)) return connection;
  return { ...connection, nodes: nodes.map((node) => presentFields<Node>(node)), ...(pageInfo !== undefined && { pageInfo: presentFields(pageInfo) }) };
}

/** `commits` with the checks of each head commit's rollup presented. */
function presentedChecks(commits: NonNullable<PullNode["commits"]>): NonNullable<PullNode["commits"]> {
  if (!Array.isArray(commits?.nodes)) return commits;
  return { ...commits, nodes: commits.nodes.map((entry) => presentedCommit(entry)) };
}

/** One `entry` of the commits with its rollup's checks presented; an entry with no rollup is answered as it is. */
function presentedCommit(entry: NonNullable<NonNullable<PullNode["commits"]>["nodes"]>[number]): typeof entry {
  const rollup = entry?.commit?.statusCheckRollup;
  if (!rollup?.contexts) return entry;
  return { ...entry, commit: { ...entry.commit, statusCheckRollup: { ...rollup, contexts: presentedNodes<CheckContextNode>(rollup.contexts) } } };
}
