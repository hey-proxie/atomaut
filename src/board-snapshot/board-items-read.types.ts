import type { RowsRun } from "../plugins/contracts/code-host-rows/record-shapes.types.ts";
import type { ReadyIssueFetch } from "./ready-rows/ready-issue-numbers.types.ts";
import type { readTouchedItems } from "./touched-item-reading.ts";

/** The seams of the board item read: the gh call, the open-ready read, the per-issue read, and the issue kept out of the floor. */
export type BoardItemsDependencies = {
  run?: RowsRun; fetchReady?: ReadyIssueFetch;
  readTouched?: typeof readTouchedItems; excludeIssueNumber?: number;
};
