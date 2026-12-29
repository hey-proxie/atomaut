import type { RowsRun } from "../../plugins/contracts/code-host-rows/record-shapes.types.ts";

/** The options of the open-ready read: the gh call it is made through, and the most rows it may return. */
export type ReadyIssueOptions = { run?: RowsRun; limit?: number; };

/** Lists the open ready issue numbers, as `fetchReadyIssueNumbers` does. */
export type ReadyIssueFetch = (options?: ReadyIssueOptions) => number[];

/** A row of the Project's page as the ready read reads it: the issue number, when the row has one. */
export type NumberedEntry = { number?: unknown; };
