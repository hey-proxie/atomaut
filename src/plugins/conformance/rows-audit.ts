// @ts-check
import type { CodeHostRows } from "../contracts/code-host-rows.types.ts";
import type { RowsAudit } from "../contracts/code-host-rows-audit.types.ts";
import { expect } from "./suite.ts";
import type { Conditional } from "./suite.types.ts";
import { refused, doesThrow, withRunRows } from "./rows-support.ts";
import type { DeferredCallTable, Subject } from "./rows-support.types.ts";
import type { Repository } from "./rows-audit.types.ts";

/** The operations of this section, each a function of the rows. */
export const AUDIT_OPERATIONS = [
  "reportedOpenIssueNumbersOf", "issueListingOf", "pullListingOf", "closingReferencesOf", "latestReopenedAtOf", "closingIssueReferencesOf", "newestLabeledAtOf", "newestCommentAtOf", "milestoneDescriptionOf",
  "blockedByAddedAtOf", "stockTimelineEventsOf", "rowLabelsAndStateOf", "mergedClosersOf", "closedAtOf", "writeHeartbeatVariable",
] as const satisfies readonly (keyof RowsAudit & keyof CodeHostRows)[];


function refusedAuditListingReads(rows: CodeHostRows, repository: Repository): DeferredCallTable {
  return {
    reportedOpenIssueNumbersOf: () => rows.reportedOpenIssueNumbersOf({ repo: repository, run: refused }),
    issueListingOf: () => rows.issueListingOf({ repo: repository, state: "open", limit: 10, fields: ["number"], what: "open issues", run: refused }),
    pullListingOf: () => rows.pullListingOf({ repo: repository, state: "open", limit: 10, fields: ["number"], what: "open PRs", run: refused }),
    closingReferencesOf: () => rows.closingReferencesOf({ repo: repository, numbers: [1], run: refused }), latestReopenedAtOf: () => rows.latestReopenedAtOf({ repo: repository, numbers: [1], run: refused }),
    closingIssueReferencesOf: () => rows.closingIssueReferencesOf({ repo: repository, numbers: [1], run: refused }),
  };
}

function refusedAuditRowReads(rows: CodeHostRows, repository: Repository): DeferredCallTable {
  return {
    newestLabeledAtOf: () => rows.newestLabeledAtOf({ repo: repository, number: 1, label: "x", run: refused }), newestCommentAtOf: () => rows.newestCommentAtOf({ repo: repository, number: 1, run: refused }),
    milestoneDescriptionOf: () => rows.milestoneDescriptionOf({ repo: repository, title: "m", run: refused }), blockedByAddedAtOf: () => rows.blockedByAddedAtOf({ repo: repository, holder: 1, blocker: 2, run: refused }),
    stockTimelineEventsOf: () => rows.stockTimelineEventsOf({ repo: repository, number: 1, run: refused }), rowLabelsAndStateOf: () => rows.rowLabelsAndStateOf({ repo: repository, number: 1, run: refused }),
    mergedClosersOf: () => rows.mergedClosersOf({ repo: repository, number: 1, run: refused }), closedAtOf: () => rows.closedAtOf({ repo: repository, number: 1, run: refused }),
  };
}

/** The checks of this section: a refused read throws or answers null, a refused write throws. Each is `withRunRows(...)` or `withRows(...)` of `rows-support.ts`. */
export const AUDIT_CHECKS: Readonly<Record<string, Conditional<Subject>>> = {
  "a read the rows could not make for the audit, the retro's stock count and the un-park throws, never an empty answer": withRunRows("no refused read is asked", ({ rows, probe }) => {
    const { repository: repository } = probe;
    const reads = { ...refusedAuditListingReads(rows, repository), ...refusedAuditRowReads(rows, repository) };
    for (const [name, read] of Object.entries(reads)) expect(doesThrow(read), `${name} must throw when the read is refused: a read that could not be made is never an empty answer`);
  }),
  "a write the rows could not make for the tick's heartbeat throws, so no caller reads it as done": withRunRows("no refused write is asked", ({ rows, probe }) => {
    const { repository: repository } = probe;
    expect(doesThrow(() => rows.writeHeartbeatVariable({ repo: repository, variable: "X", value: "1", run: refused })), "a heartbeat that was refused must throw");
  }),
};
