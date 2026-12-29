import type { conditionalReader } from "./conditional-github-reads.ts";

/** A row page to draw, and what it is drawn from; `null` is "unknown", which is always drawn again. */
export type WantedRow = { row: number; input: string | null };

/** The window of the closed rows wanted: how many of them, and the earliest closing time. */
export type RecentWindow = Readonly<{ count: number; since: number }>;

/** What of one issue of the list is kept: its number, when it closed and changed, and whether it is a pull request. */
export type ListedIssue = { number: number; closed_at?: string; updated_at?: string; pull_request: boolean };

/** One issue as the issues endpoint lists it. */
export type IssueListItem = { number: number; closed_at?: string; updated_at?: string; pull_request?: unknown };

/** The inputs of reading one page of the closed-rows list. */
export type GatherInput = { repository: string; since: number; page: number; count: number; closed: ListedIssue[]; readFresh: ReturnType<typeof conditionalReader>["readFresh"] };

/** The inputs of whether nothing unread can displace the newest closings. */
export type DisplaceInput = { closed: ListedIssue[]; count: number; lastUpdated: string | undefined };
