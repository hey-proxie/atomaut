import type { RowsBoardAndWorkflowReads } from "./release-and-window-reads/board-and-workflow-reads.types.ts";
import type { RowsListingReads } from "./release-and-window-reads/listing-reads.types.ts";
import type { RowsPublishing } from "./release-and-window-reads/publishing.types.ts";
import type { RowsReleaseHistoryReads } from "./release-and-window-reads/release-reads.types.ts";
import type { RowsWindowActivityReads } from "./release-and-window-reads/window-activity-reads.types.ts";

/**
 * The row-mode reads and writes of releases, discussions and time windows, and the team, workflow and board reads that the release and window modules make.
 */

export interface RowsReleaseReads extends RowsReleaseHistoryReads, RowsListingReads, RowsPublishing, RowsWindowActivityReads, RowsBoardAndWorkflowReads {}
