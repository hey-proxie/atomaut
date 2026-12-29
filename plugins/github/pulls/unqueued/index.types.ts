import type { CommitNode, LabelNode, NodeConnection, TimelineNode, VerdictReviewNode } from "../pull-node.types.ts";

/** A pull request as the approved-and-unqueued query asks for it. */
export type UnqueuedNode = {
  number: number;
  url: string;
  title: string;
  headRefOid: string;
  isDraft?: boolean;
  labels?: NodeConnection<LabelNode>;
  latestOpinionatedReviews?: NodeConnection<VerdictReviewNode>;
  commits?: NodeConnection<{ commit?: CommitNode }>;
  removals?: NodeConnection<TimelineNode>;
  since?: NodeConnection<TimelineNode>;
  reviewDecision: string | null;
  autoMergeRequest: { enabledAt?: string } | null;
  mergeQueueEntry: { state?: string } | null;
  author: { login?: string } | null;
};

/** One repository of the query: its open pull requests. */
export type UnqueuedRepositoryNode = { pullRequests?: NodeConnection<UnqueuedNode> };

/** The `data` of the query: each repository under its alias, `null` for one GitHub could not resolve. */
export type UnqueuedData = Record<string, UnqueuedRepositoryNode | null>;
