import type { RowsHelpers } from "../../../../src/plugins/contracts/code-host-rows.ts";
import type { CodeHostRows } from "../../../../src/plugins/contracts/code-host-rows.ts";
import type { RowsAudit } from "../../../../src/plugins/contracts/code-host-rows-audit.types.ts";
import type { RowsRunners } from "../index.ts";
import {
  blockedByAddedAtOf, closedAtOf, closingIssueReferencesOf, closingReferencesOf, issueListingOf, latestReopenedAtOf, mergedClosersOf, milestoneDescriptionOf, newestCommentAtOf, newestLabeledAtOf, pullListingOf,
  reportedOpenIssueNumbersOf, rowLabelsAndStateOf, stockTimelineEventsOf, writeHeartbeatVariable,
} from "./audit-reads.ts";

/** The operations of this section. */
export type AuditRows = Pick<CodeHostRows, keyof RowsAudit>;

/**
 * Each operation throws when `gh` refuses, because what a caller does with a refusal stays in core.
 * Each runs on the `run` its caller hands it, the audit's, the gate's or the tick's, and none of these callers lets the code host choose.
 * @param _runners the runners the callers hand over
 * @param _helpers returns the rows helpers when called
 */
export function auditRowsOf(_runners: RowsRunners, _helpers: () => RowsHelpers): AuditRows {
  return {
    reportedOpenIssueNumbersOf, issueListingOf, pullListingOf, closingReferencesOf, latestReopenedAtOf, closingIssueReferencesOf, newestLabeledAtOf, newestCommentAtOf, milestoneDescriptionOf, blockedByAddedAtOf,
    stockTimelineEventsOf, rowLabelsAndStateOf, mergedClosersOf, closedAtOf, writeHeartbeatVariable,
  };
}
