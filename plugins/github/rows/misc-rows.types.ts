import type { CodeHostRows } from "../../../src/plugins/contracts/code-host-rows.types.ts";
import type { RowsRun } from "../../../src/plugins/contracts/code-host-rows/record-shapes.types.ts";

/** The operations of the miscellaneous group of GitHub row reads and writes. */
export type MiscRows = Pick<CodeHostRows, "labelEventsOf" | "removeLabelsFromRow" | "closingTimelineTextOf" | "closedRowListingTextOf" | "labelEventLogTextOf" | "pullStatesOf" | "pullStatesOfBranchIn" | "rowFactsIn"
  | "openRestListingOf" | "rowBodyIn">;

/** The arguments of a listing of the open issues or pull requests of a repository. */
export type OpenRestListingArguments = { repo: string; kind: "issues" | "pulls"; run: RowsRun };

/** The arguments of reading one page of a listing of the open issues or pull requests of a repository. */
export type OpenRestPageArguments = OpenRestListingArguments & { page: number };

/** The open rows of one page of a listing, and whether that page was the last one. */
export type OpenRestPage = { rows: object[]; isLast: boolean };

/** The arguments of a read of the pull requests of one branch of a repository. */
export type RepositoryBranchArguments = { repo: string; branch: string; run: RowsRun };

/** The arguments of a read of the label events of one row of a repository. */
export type RowEventsArguments = { repo: string; row: number; run: RowsRun };

/** The arguments of removing labels from one row of a repository. */
export type RowLabelsRemovalArguments = { repo: string; number: number; labels: readonly string[]; run: RowsRun };
