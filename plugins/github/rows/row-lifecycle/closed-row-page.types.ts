import type { RowsRun } from "../../../../src/plugins/contracts/code-host-rows/record-shapes.types.ts";

/** The arguments of one page of the closed rows on a Project: the repository, the cursor, the Project, and the executor that asks. */
export type ClosedRowPageArguments = { owner: string; name: string; after: string | null; projectNumber: number; run: RowsRun };

/** The arguments of the query for one page of the closed rows: the repository and the cursor of the page before. */
export type ClosedRowQueryArguments = { owner: string; name: string; after: string | null };

/** A page's answer, as far as its errors are read. */
export type RawErrorsAnswer = { errors?: unknown };

/** A page's answer, as far as its repository's issues are read. */
export type RawPageAnswer = { data?: { repository?: { issues?: unknown } } };

/** The issues connection of a page: its nodes and its page information, each possibly absent. */
export type RawIssueConnection = { nodes?: unknown; pageInfo?: { hasNextPage?: unknown; endCursor?: unknown } };

/** A Project membership of an issue, as far as its Project's number is read. */
export type RawProjectItem = { project?: { number?: unknown } };

/** The Project memberships of an issue, as the read counts them: every fetched membership, and how many the issue has. */
export type ProjectItemsRead = { nodes: unknown[]; totalCount: number };

/** The Project memberships of an issue as the page gives them, each part possibly absent. */
export type RawProjectItems = { totalCount?: unknown; nodes?: unknown };

/** A node of a page's issues, as far as its number and Project memberships are read. */
export type RawNumberedNode = { number?: unknown; projectItems?: RawProjectItems };

/** A row of a test's page: its number, the numbers of the Projects it is on, and its membership total when that is not the count of them. */
export type ClosedRowsPageEntry = { number: number; projectNumbers?: number[]; totalCount?: number };
