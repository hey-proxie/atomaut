import type { CodeHostRows } from "../../contracts/code-host-rows.types.ts";
import type { ClosingReference, RowsAudit } from "../../contracts/code-host-rows-audit.types.ts";
import type { FakeRowsWorld } from "../code-host-rows.ts";

/** What a test seeds for this section beyond the world's rows and pull requests, and what the tick wrote. */
export type FakeAudit = {
  /** The numbers GitHub's search index reports open, by repository; absent is the open rows the world holds (the two agree). */
  reportedOpen: Map<string, number[]>;
  /** When a row was last reopened (ISO), by `owner/name#number`; absent is a row that never was. */
  reopenedAt: Map<string, string>;
  /** The milestones of a repository: their titles and descriptions, by `owner/name`; absent is a repository with none. */
  milestones: Map<string, { title: string; description: string | null }[]>;
  /** When a blocker edge was added (ISO), by `owner/name#holder->blocker`; absent is an edge with no event. */
  blockedByAdded: Map<string, string>;
  /** The repository variables the tick set, by `owner/name/VARIABLE`. (The comments it replaced the body of are `editComment`s of the world's rows.) */
  variables: Map<string, string>;
};

export type Operations = Pick<CodeHostRows, keyof RowsAudit>;

export type Listings = Pick<Operations, "reportedOpenIssueNumbersOf" | "issueListingOf" | "pullListingOf" | "closingReferencesOf" | "latestReopenedAtOf" | "closingIssueReferencesOf">;

export type Facts = Pick<Operations, "newestLabeledAtOf" | "newestCommentAtOf" | "milestoneDescriptionOf" | "blockedByAddedAtOf" | "stockTimelineEventsOf" | "rowLabelsAndStateOf" | "mergedClosersOf" | "closedAtOf">;

export type Heartbeat = Pick<Operations, "writeHeartbeatVariable">;

/** The options of a test asking an issue listing: its limit and an optional milestone. */
export type ListingAskOptions = { limit?: number; milestone?: string };

/** A listing answer a test only counts the rows of. */
export type UnreadListing = { rows: unknown[] };

/** A listing answer of numbered rows, each with its blockers when they were read. */
export type NumberedListing = { rows: { number: number; blockedBy?: unknown }[] };

/** The arguments of an operation the audit asks a fake for: its world, its name, the repository and the number it reads. */
export type AskedOperation = Readonly<{ world: FakeRowsWorld; operation: string; repo: string; number?: number }>;

/** The closing references of a list of rows: by row number, or the reason the rows could not be read. */
export type ClosingReferencesAnswer = { references: Map<number, ClosingReference[]> } | { unreadable: string };

/** What the fake holds of a row or a pull request, by the field of the listing it goes in: a value, or either empty one. */
export type HeldFields<Listed> = { readonly [Field in keyof Listed]: unknown };
