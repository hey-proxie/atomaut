/** A GraphQL page of the fake code host as it pages honestly: what a test changes before the board reads it. */
export type IssuesPage = { data: { repository: { issues: IssueConnection } } };

/** The `issues` connection of one page. */
export type IssueConnection = { totalCount: number; pageInfo: PageCursor; nodes: IssueNode[] };

/** Where a page ends, and whether a further one exists. */
export type PageCursor = { hasNextPage: boolean; endCursor: string | null };

/** One issue of a page, as far as a test changes it. */
export type IssueNode = { number: number; labels: LabelConnection };

/** The labels of one issue, with how many it carries. */
export type LabelConnection = { totalCount: number; nodes: LabelNode[] };

/** One label, by its name. */
export type LabelNode = { name: string };

/** Changes the page the fake code host answers with: given the honest page and the cursor it was asked for, returns what to give instead, which may be no page at all. */
export type IssuePageFault = (page: IssuesPage, after: string | null) => unknown;

/** A listed issue, read for its number only. */
export type NumberedIssue = { number: number };
