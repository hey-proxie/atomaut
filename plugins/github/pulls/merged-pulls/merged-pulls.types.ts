import type { AsyncGh } from "../../index.types.ts";
import type { ActorNode, AuthoredNode, NodeConnection, TimelineNode } from "../pull-node.types.ts";

/** A repository that cannot be read, and what `gh` does for it. */
export type UnreadCase = { name: string; repository: string; answer: () => Promise<string> };

/** A list of a pull request: the `field` of GitHub's that holds it under `name`, the `size` a search asks for, what of each node, and whether the pull request as read `isEnough` with no more of it. */
export type Connection = Readonly<{ name: ConnectionName; field: string; size: number; filter: string; selection: string; isBackward: boolean; isEnough: (pull: SearchedNode) => boolean }>;

/** The list being read of the pull request `id`. */
export type PageAsk = Readonly<{ connection: Connection; id: string; gh: AsyncGh }>;

/** The names a pull request's lists are read under. */
export type ConnectionName = "reviews" | "approvals" | "timelineItems";

/** One entry of a list of a searched pull request: a review, an approval or a removal from the merge queue. */
export type MergedEntryNode = TimelineNode & { author?: ActorNode; submittedAt?: string };

/** A pull request as the search of the merged ones gives it, with each of its lists under {@link ConnectionName}. */
export type SearchedNode = AuthoredNode & { id: string; number: number; url: string; createdAt: string; mergedAt: string; body?: string | null } & Partial<Record<ConnectionName, NodeConnection<MergedEntryNode>>>;

/** GraphQL's `data` for one page of the search. */
export type SearchData = { repository?: unknown; search?: { issueCount: number; nodes?: SearchedNode[]; pageInfo?: { hasNextPage?: boolean; endCursor: string } } };
