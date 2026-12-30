import type { ClosedIssue } from "./index.types.ts";

/** A criterion whose status in the criterion table contradicts its own closed, completed row. */
export type CoverageDisagreement = { criterion: string, status: string, row: ClosedIssue };
