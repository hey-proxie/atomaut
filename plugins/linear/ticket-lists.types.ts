import type { Connection, IssueNode } from "./ticket-fields.types.ts";

/** How the Pick view's list is read: the query, its variables beside the page cursor `after`, and where the page sits in the answer. */
export type PickQuery = Readonly<{ text: string; variables: Readonly<Record<string, string>>; page: (data: unknown) => Connection }>;

/** A read of one page of a list: the list, and the cursor of the page, null for the first. */
export type PickPageRequest = Readonly<{ list: PickQuery; after: string | null }>;

/** The answer to the read of the Pick view's assigned tickets: the viewer's assigned issues. */
export type AssignedIssuesData = { viewer: { assignedIssues: Connection } };

/** The answer to a read of tickets: one page of the issues. */
export type IssuesData = { issues: Connection };

/** A query's text and the variables it is read with. */
export type ScopedQuery = { text: string; variables: Record<string, string> };

/** The answer to a search of tickets by words: the tickets it found, in Linear's order. */
export type SearchData = { searchIssues: { nodes: IssueNode[] } };
