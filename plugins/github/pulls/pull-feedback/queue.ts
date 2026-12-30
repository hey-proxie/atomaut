import type { PullQueue, QueueRemoval } from "../../../../src/plugins/contracts/code-host.ts";
import { time } from "../pull-check-reading.ts";
import type { TimelineNode } from "../pull-node.types.ts";
import type { PullNode } from "../pull-snapshot.types.ts";
import type { QueueFeedback } from "./queue.types.ts";

/**
 * The queue's part of the feedback: left out when the host did not say.
 * @param pr the pull request's node as the query returns it
 */
export const queueFeedback = (pr: PullNode): QueueFeedback => {
  const queue = queueOf(pr);
  return queue === undefined ? {} : { queue };
};

/**
 * Whether a node of the timeline is the merge queue removing the pull request.
 * @param node the timeline's node
 */
const isRemoval = (node: TimelineNode): boolean => node?.__typename === "RemovedFromMergeQueueEvent";

/**
 * What the merge queue did to the pull request, from the query's timeline (contract 1.21), or undefined when the answer carries none, which is "the host did not say" and never "no removals". The timeline holds only removals, commits and
 * force-pushes, oldest first, so the removals since the head last moved are the ones after the last node that is not a removal. A pull request in the queue now has a `mergeQueueEntry`.
 * @param pr the pull request's node as the query returns it
 */
export function queueOf(pr: PullNode): PullQueue | undefined {
  const nodes = pr.timelineItems?.nodes;
  if (!Array.isArray(nodes)) return undefined;
  const lastPush = nodes.findLastIndex((node) => !isRemoval(node));
  const removals = nodes.slice(lastPush + 1).map((node): QueueRemoval => ({
    at: time(node.createdAt ?? null) ?? 0, reason: typeof node.reason === "string" ? node.reason : "unknown", actor: typeof node.actor?.login === "string" ? node.actor.login : null,
    groupCommit: typeof node.beforeCommit?.oid === "string" ? node.beforeCommit.oid : null,
  }));
  return { queued: pr.mergeQueueEntry !== null && pr.mergeQueueEntry !== undefined, removals };
}
