/** The rows' pure helpers and rules, which answer from what they are handed: approvals, pages, arming, blockers and the queue's ejections. */

import type { CodeHostRows } from "../../../contracts/code-host-rows.types.ts";
import { doesThrow, withRows } from "../../rows-support.ts";
import type { Subject } from "../../rows-support.types.ts";
import { expect } from "../../suite.ts";
import type { Conditional } from "../../suite.types.ts";

export const HELPER_CHECKS: Readonly<Record<string, Conditional<Subject>>> = {
  "the rows' pure helpers answer as the callers that sweep approvals and fold pages expect": withRows("no helper is asked", ({ rows }) => {
    const reviews = [
      { reviewer: "a", state: "APPROVED", commitId: "1", submittedAt: "2026-10-01T00:00:00Z" }, { reviewer: "a", state: "CHANGES_REQUESTED", commitId: "2", submittedAt: "2026-10-02T00:00:00Z" },
      { reviewer: "b", state: "COMMENTED", commitId: "3", submittedAt: "2026-10-03T00:00:00Z" }, { reviewer: "b", state: "APPROVED", commitId: "4", submittedAt: "2026-10-04T00:00:00Z" },
    ];
    expect(JSON.stringify(rows.latestApprovals(reviews).map(({ reviewer }) => reviewer)) === '["b"]', "an approval stands only until its reviewer's newest opinion changes it: a is not an approver after asking for changes");
    const ask = { kind: "pullRequests", states: ["MERGED"], orderBy: "UPDATED_AT", repo: "o/r", select: "number", newest: 1 } as const;
    expect(rows.isSinceRead(rows.sincePageArguments(ask, null)) && !rows.isRowsByLabelRead(rows.sincePageArguments(ask, null)), "a window page is recognised as a window page, and not as a read by label");
    const listed = rows.asListJson({ labels: { nodes: [{ name: "x" }] }, number: 1 });
    expect(Array.isArray(listed.labels) && listed.number === 1, "asListJson must turn a connection into its list and leave a scalar alone");
    expect(doesThrow(() => rows.parsePage("{}", ask)), "a page that is not a connection must throw: 'could not read' is never an empty page");
  }),
};

export const ROWS_RULE_CHECKS: Readonly<Record<string, Conditional<Subject>>> = {
  "the rows' rules for arming answer as the callers that arm and guard expect": withRows("no rule is asked", ({ rows }) => {
    expect(!rows.armedFromApi(null) && !rows.armedFromApi({}) && rows.armedFromApi({ merged: true }) && rows.armedFromApi({ autoMergeRequest: { enabledAt: "t" } }) && rows.armedFromApi({ mergeQueueEntry: { state: "QUEUED" } }),
      "a pull request is armed when it merged, auto-merges or sits in the merge queue, and nobody has armed one that is none of those");
    armedReasonRules(rows);
    const blockers = rows.openBlockersOf({ blockedBy: { nodes: [node("OPEN"), { number: 5, state: "CLOSED" }, { number: 6 }] } });
    expect(JSON.stringify(blockers) === "[4,6]", "a blocker is open unless it is known closed");
    expect(rows.openBlockersOf({}) === null && rows.openBlockersOf({ blockedBy: { nodes: [{ number: 5, state: "CLOSED" }], totalCount: 3 } }) === null, "a list that cannot be trusted whole is null, never 'no blockers'");
    queueEjectionRules(rows);
  }),
};

/**
 * A node of the open blockers list, as GitHub names one.
 * @param state the node's state, such as OPEN or CLOSED
 */
const node = (state: string) => ({ number: 4, state });

/**
 * A timeline of a pull request that was queued, then removed for the given reason.
 * @param reason why the pull request was removed from the queue
 */
const queued = (reason: string) => ({ timelineItems: { nodes: [{ __typename: "AddedToMergeQueueEvent", createdAt: "t1" }, { __typename: "RemovedFromMergeQueueEvent", createdAt: "t2", reason }] } });

function armedReasonRules(rows: CodeHostRows): void {
  expect(rows.armedReason({ merged: true, mergeQueueEntry: {} }) === "it is already merged" && rows.armedReason({ mergeQueueEntry: {} }) === "it is already queued to merge"
    && rows.armedReason({ autoMergeRequest: {} }) === "auto-merge is already enabled on it" && rows.armedReason({}) === null, "the most advanced armed state is named, and an unarmed one has no reason");
  expect(rows.settledReason("MERGED") === "it is already merged" && rows.settledReason("CLOSED") === "it is already closed" && rows.settledReason("OPEN") === null && rows.settledReason(null) === null,
    "only merged and closed leave nothing to arm; an unread state is not one");
}

function queueEjectionRules(rows: CodeHostRows): void {
  expect(rows.queueEjectionOf(queued("failed_checks"))?.ejected === true && rows.queueEjectionOf(queued("manual"))?.ejected === false, "only a removal for failed checks is an ejection");
  expect(rows.queueEjectionOf({ ...queued("failed_checks"), mergeQueueEntry: { state: "QUEUED" } })?.ejected === false, "a pull request in the queue now is not ejected, whatever the history says");
  expect(rows.queueEjectionOf({}) === null && rows.queueEjectionOf(null) === null, "an answer with no history is null, never 'not ejected'");
}
