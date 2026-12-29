/**
 * The nodes GitHub's GraphQL answers a pull request read with. A field every query of a node's type asks for is always there, `null` where there is none. A field only some answers of a type carry is optional, and a node
 * that has one is passed through `presentFields` where it is parsed, so it is then left out where there is none.
 */

/** Who did something: a login and the kind of account it is. */
export type ActorNode = { login?: string; __typename?: string };

/** A node that names who wrote it: `null` for a deleted account. */
export type AuthoredNode = { author: ActorNode | null };

/** A connection: its nodes, and whether another page of them follows. */
export type NodeConnection<Node> = { nodes?: Node[]; pageInfo?: PageShape };

/** What a connection says of the pages beside the one read. */
export type PageShape = { hasNextPage?: boolean; hasPreviousPage?: boolean; endCursor?: string; startCursor?: string };

/** A label of a pull request. */
export type LabelNode = { name?: string };

/** One check of a head's rollup: a check run by its `name`, a commit status by its `context`. `isRequired` is set from the names the base requires. */
export type CheckContextNode = { __typename?: string; name?: string; context?: string; status?: string; state?: string; startedAt?: string; createdAt?: string; targetUrl?: string; isRequired?: boolean;
  conclusion?: string; completedAt?: string; detailsUrl?: string };

/** The rollup of a commit's checks. */
export type RollupNode = { state?: string; contexts?: NodeConnection<CheckContextNode> };

/** A head commit, with its rollup: `null` for a commit with no check run. */
export type CommitNode = { oid?: string; committedDate?: string; statusCheckRollup: RollupNode | null };

/** A commit a timeline event names, with its rollup where the query asks for it. */
export type TimelineCommit = { oid?: string; statusCheckRollup?: RollupNode };

/** A review as far as its verdict: its state and the head it was given at. */
export type VerdictReviewNode = { state?: string; commit: { oid?: string } | null };

/** A review of a pull request, with who wrote it, when and what. */
export type ReviewEntryNode = AuthoredNode & VerdictReviewNode & { body?: string; url?: string; submittedAt: string | null };

/** A conversation comment. */
export type CommentEntryNode = AuthoredNode & { createdAt?: string; body?: string; url?: string; lastEditedAt: string | null };

/** A comment of a review thread. */
export type ThreadCommentNode = AuthoredNode & { createdAt?: string; body?: string; url?: string; path?: string; line: number | null };

/** A review thread. */
export type ThreadNode = { isResolved?: boolean; comments?: NodeConnection<ThreadCommentNode> };

/** One event of a timeline: each kind of event fills the fields its fragment asks for. */
export type TimelineNode = { __typename?: string; createdAt?: string; reason?: string; state?: string; actor?: ActorNode; commit?: { oid?: string }; afterCommit?: { oid?: string }; beforeCommit?: TimelineCommit };

/** A check the base requires. */
export type RequiredCheckNode = { context?: unknown };

/** A rule of a ruleset. */
export type BaseRuleNode = { type?: string; parameters?: { requiredStatusChecks?: RequiredCheckNode[] } };

/** The base branch, with what it requires. */
export type BaseRefNode = { rules?: NodeConnection<BaseRuleNode>; branchProtectionRule: { requiredStatusChecks?: RequiredCheckNode[] } | null };
