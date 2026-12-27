/**
 * The types of the board-truth audit: the facts it reads, the rows and findings it judges and writes.
 */

/** A row of the board as the audit reads it. */
export type BoardRow = { number: number, title?: string, body?: string, state?: string, stateReason?: string, labels?: (string | { name?: string })[], comments?: RowComment[], subIssuesSummary?: { total: number, completed: number }, createdAt?: string };
export type RowComment = { author: { login?: string } | null, body?: string, createdAt?: string, url?: string };
