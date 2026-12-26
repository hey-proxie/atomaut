/** A GraphQL page of the fake code host, read loosely by the tests, each of which reaches into a different part of it. */
export type IssuesPage = any;

/** Changes the page the fake code host answers with: given the honest page and the cursor it was asked for, returns the page to give instead. */
export type IssuePageFault = (page: IssuesPage, after: string | null) => IssuesPage;

/** A listed issue, read for its number only. */
export type NumberedIssue = { number: number };
