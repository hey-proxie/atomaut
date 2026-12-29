import type { IssueRow } from "../../board-data/issue-listing.types.ts";

/** The rows the Queue section counts. */
export type QueueFacts = { open: IssueRow[]; ready: IssueRow[]; awaiting: IssueRow[] };
