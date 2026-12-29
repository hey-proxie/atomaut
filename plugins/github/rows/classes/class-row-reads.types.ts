import type { RowsRun } from "../../../../src/plugins/contracts/code-host-rows/record-shapes.types.ts";
/** The arguments that narrow a listing of closed rows, and the `jq` filter that keeps what each row carries. */
export type ClosedListingRequest = { extra: readonly string[]; projection: string };

/** The arguments of a read of the closed rows of a class label. */
export type ClosedClassRowsArguments = { repo: string; classLabel: string | null; perPage: number; run: RowsRun };

/** The arguments of a read of a repository's listing, one page of `perPage` rows. */
export type RepositoryListingArguments = { repo: string; perPage: number; run: RowsRun };

/** The arguments of a read of the rows that carry one label. */
export type LabelledRowsArguments = { repo: string; label: string; run: RowsRun };

/** The arguments of a read of the commit authors of the main branch since a day. */
export type CommitLoginsArguments = { repo: string; since: Date; run: RowsRun };

/** The window of a read of merged pull requests: its first day, and the most pages it may take. */
export type MergedPullsWindow = { since: string; maxPages: number };

/** The request the plugin's read of merged pull requests is made with. */
export type MergedPullsReaderRequest = { repo: string; select: string; run: RowsRun; window: MergedPullsWindow };

/** The plugin's read of merged pull requests, as this file uses it. */
export type MergedPullsReader = (request: MergedPullsReaderRequest) => Record<string, unknown>[];

/** The arguments of a read of the merged pull requests since a day. */
export type MergedPullsArguments = { repo: string; since: Date; maxPages: number; run: RowsRun };

/** A merged pull request as the connection lists it: its author's login, when there is one. */
export type MergedPullRow = { number: number; author: { login?: string } | null; title: string; body: string };

/** The arguments of a read of the open rows that carry one label. */
export type OpenRowsCarryingLabelArguments = { repo: string; label: string; limit: number; run: RowsRun };

/** A row as the selection of {@link LabelledRowRead} asks for it. */
export type LabelledSelection = { number: number; title: string; state: string } & Partial<{ closedAt: string | null }>;
