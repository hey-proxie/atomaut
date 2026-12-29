import type { CommitNode, LabelNode, NodeConnection, ReviewEntryNode, TimelineNode } from "../pull-node.types.ts";

/** A pull request as the approved-and-unqueued query asks for it. */
export type UnqueuedNode = {
  number: number;
  url: string;
  title: string;
  headRefOid: string;
  isDraft?: boolean;
  labels?: NodeConnection<LabelNode>;
  latestOpinionatedReviews?: NodeConnection<ReviewEntryNode>;
  commits?: NodeConnection<{ commit?: CommitNode }>;
  removals?: NodeConnection<TimelineNode>;
  since?: NodeConnection<TimelineNode>;
} & Partial<{ reviewDecision: string | null; autoMergeRequest: { enabledAt?: string } | null; mergeQueueEntry: { state?: string } | null; author: { login?: string } | null }>;

/** One repository of the query: its open pull requests. */
export type UnqueuedRepositoryNode = { pullRequests?: NodeConnection<UnqueuedNode> };

/** The `data` of the query: each repository under its alias, `null` for one GitHub could not resolve. */
export type UnqueuedData = Partial<Record<string, UnqueuedRepositoryNode | null>>;
