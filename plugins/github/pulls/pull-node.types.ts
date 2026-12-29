/**
 * The nodes GitHub's GraphQL answers a pull request read with. A field is there when the query asked for it and GitHub answered it, so each is optional; one that is also in a `Partial<{ ... | null }>` is answered
 * `null` where there is none.
 */

/** Who did something: a login and the kind of account it is. */
export type ActorNode = { login?: string; __typename?: string };

/** A node that names who wrote it: `null` for a deleted account. */
export type AuthoredNode = Partial<{ author: ActorNode | null }>;

/** A connection: its nodes, and whether another page of them follows. */
export type NodeConnection<Node> = { nodes?: Node[]; pageInfo?: PageShape };

/** What a connection says of the pages beside the one read. */
export type PageShape = { hasNextPage?: boolean; hasPreviousPage?: boolean } & Partial<{ endCursor: string | null; startCursor: string | null }>;

/** A label of a pull request. */
export type LabelNode = { name?: string };

/** One check of a head's rollup: a check run by its `name`, a commit status by its `context`. `isRequired` is set from the names the base requires. */
export type CheckContextNode = { __typename?: string; name?: string; context?: string; status?: string; state?: string; startedAt?: string; createdAt?: string; targetUrl?: string; isRequired?: boolean }
  & Partial<{ conclusion: string | null; completedAt: string | null; detailsUrl: string | null }>;

/** The rollup of a commit's checks. */
export type RollupNode = { state?: string; contexts?: NodeConnection<CheckContextNode> };

/** A commit, with its rollup: `null` for a commit with no check run. */
export type CommitNode = { oid?: string; committedDate?: string } & Partial<{ statusCheckRollup: RollupNode | null }>;

export type ReviewEntryNode = AuthoredNode & { state?: string; body?: string; url?: string } & Partial<{ submittedAt: string | null; commit: { oid?: string } | null }>;

/** A conversation comment or a comment of a review thread. */
export type CommentEntryNode = AuthoredNode & { createdAt?: string; body?: string; url?: string; path?: string } & Partial<{ lastEditedAt: string | null; line: number | null }>;

/** A review thread. */
export type ThreadNode = { isResolved?: boolean; comments?: NodeConnection<CommentEntryNode> };

/** One event of a timeline: each kind of event fills the fields its fragment asks for. */
export type TimelineNode = { __typename?: string; createdAt?: string; reason?: string; state?: string }
  & Partial<{ actor: ActorNode | null; commit: { oid?: string } | null; afterCommit: { oid?: string } | null; beforeCommit: CommitNode | null }>;

/** A check the base requires. */
export type RequiredCheckNode = { context?: unknown };

/** A rule of a ruleset. */
export type BaseRuleNode = { type?: string; parameters?: { requiredStatusChecks?: RequiredCheckNode[] } };

/** The base branch, with what it requires. */
export type BaseRefNode = { rules?: NodeConnection<BaseRuleNode> } & Partial<{ branchProtectionRule: { requiredStatusChecks?: RequiredCheckNode[] } | null }>;
