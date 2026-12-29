import type { BoardMembershipItem } from "../../../../src/plugins/contracts/code-host-rows/answer-shapes.types.ts";
import type { ReadGh, RowsTracker as Tracker } from "../../../../src/plugins/contracts/code-host-rows/record-shapes.types.ts";

/** The page information of a project items read. */
export type ProjectItemsPageInfo = { hasNextPage: boolean; endCursor: string };

/** The arguments of `isIssueOnBoard`. */
export type IsIssueOnBoardArguments = { read: ReadGh; tracker: Tracker; };

/** The arguments of `searchPage`. */
export type SearchPageArguments = { read: ReadGh; tracker: Tracker };

/** A project item, as the membership read carries it. */
export type ProjectItemCarrying = { item: BoardMembershipItem };

/** A cursor of a paged read, which may be absent. */
export type CursorCarrying = { cursor: string | null };

/** The arguments of `projectItemsPage`. */
export type ProjectItemsPageArguments = { issueNumber: number; cursor: string | null; read: ReadGh; repo: string; };

/** What `projectItemsPage` answers. */
export type ProjectItemsPageResult = { nodes: BoardMembershipItem[]; hasNextPage: boolean; endCursor: string | null; };

/** What `pageOfMembership` answers. */
export type PageOfMembershipResult = { nodes: BoardMembershipItem[]; hasNextPage: boolean; endCursor: string | null; };

/** A project item, as the board membership read answers it. */
export type ProjectItemRead = { number?: unknown; owner?: { login?: unknown; }; };

/** The `projectItems` connection of an issue as GraphQL answers it. */
export type ProjectItemsConnection = { nodes: BoardMembershipItem[]; pageInfo?: { hasNextPage?: boolean } & Partial<{ endCursor: string | null }> };

/** GraphQL's answer to the read of an issue's Project membership. */
export type MembershipAnswer = { data?: { repository?: { issue?: { projectItems?: ProjectItemsConnection } } } };
