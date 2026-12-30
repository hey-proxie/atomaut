/** What a refused run must do to the reads and writes of the work gate. */

import type { CodeHostRows } from "../../../contracts/code-host-rows.types.ts";
import { doesThrow, refused, withRunRows } from "../../rows-support.ts";
import type { Subject } from "../../rows-support.types.ts";
import { expect, isString } from "../../suite.ts";
import type { Conditional } from "../../suite.types.ts";
import type { RowsCall } from "../rows-checks.types.ts";

export const WORK_GATE_CHECKS: Readonly<Record<string, Conditional<Subject>>> = {
  "a read the rows could not make for the work gate throws or answers null, never an empty answer": withRunRows("no refused read is asked", ({ rows, probe }) => {
    const { repository } = probe;
    const reads = { ...workGateEventReads(rows, repository), ...workGateStateReads(rows, repository) };
    for (const [name, read] of Object.entries(reads)) expect(doesThrow(read), `${name} must throw when the read is refused: a read that could not be made is never an empty answer`);
    refusedWorkGateAnswersAreNull(rows, repository);
  }),
  "a write the rows could not make for the work gate throws, so no caller reads it as done": withRunRows("no refused write is asked", ({ rows, probe }) => {
    const { repository } = probe;
    const writes: Record<string, RowsCall> = {
      commentOnRow: () => rows.commentOnRow({ number: 1, body: "b", run: refused }), addLabelToRow: () => rows.addLabelToRow({ number: 1, label: "x", run: refused }),
      removeLabelFromRow: () => rows.removeLabelFromRow({ number: 1, label: "x", run: refused }), setRowBody: () => rows.setRowBody({ number: 1, body: "b", run: refused }),
      ensureLabel: () => rows.ensureLabel({ name: "x", description: "d", run: refused }), fileLabelledRow: () => rows.fileLabelledRow({ title: "t", label: "x", body: "b", run: refused }),
      addLabelToRowByApi: () => rows.addLabelToRowByApi({ repo: repository, number: 1, label: "x", run: refused }), markPullReady: () => rows.markPullReady({ number: 1, run: refused }),
      addRowToProject: () => rows.addRowToProject({ owner: "o", projectNumber: 1, url: "https://github.com/o/r/issues/1", run: refused }),
      setProjectStatus: () => rows.setProjectStatus({ owner: "o", projectNumber: 1, url: "https://github.com/o/r/issues/1", status: "Ready", run: refused }),
    };
    for (const [name, write] of Object.entries(writes)) expect(doesThrow(write), `${name} must throw when the write is refused`);
  }),
};

function workGateEventReads(rows: CodeHostRows, repository: string): Record<string, RowsCall> {
  return {
    unlabeledEventsOf: () => rows.unlabeledEventsOf({ repo: repository, number: 1, run: refused }), labeledEventTimesOf: () => rows.labeledEventTimesOf({ number: 1, label: "x", run: refused }),
    newestLabellerOf: () => rows.newestLabellerOf({ number: 1, label: "x", run: refused }), commentActivityOf: () => rows.commentActivityOf({ number: 1, run: refused }),
    rowTimelineOf: () => rows.rowTimelineOf({ repo: repository, number: 1, run: refused }), waitRefOf: () => rows.waitRefOf({ repo: repository, number: 1, run: refused }), incidentItemOf: () => rows.incidentItemOf({ ref: `${repository}#1`, run: refused }),
    rowBodyOf: () => rows.rowBodyOf({ number: 1, run: refused }), rowForPromotion: () => rows.rowForPromotion({ repo: repository, number: 1, run: refused }), issueEventsPage: () => rows.issueEventsPage({ repo: repository, page: 1, pageSize: 10, run: refused }),
  };
}

function workGateStateReads(rows: CodeHostRows, repository: string): Record<string, RowsCall> {
  return {
    closedPullsPage: () => rows.closedPullsPage({ repo: repository, page: 1, pageSize: 10, run: refused }), mainTipOf: () => rows.mainTipOf({ run: refused }), pullsOfBranch: () => rows.pullsOfBranch({ branch: "b", limit: 10, run: refused }),
    newestMergedPulls: () => rows.newestMergedPulls({ run: refused }), pullFileNamesOf: () => rows.pullFileNamesOf({ number: 1, run: refused }), commitShasOf: () => rows.commitShasOf({ repo: repository, number: 1, run: refused }),
    compareDiffOf: () => rows.compareDiffOf({ repo: repository, base: "main", head: "a".repeat(40), run: refused }), failingCheckNamesAt: () => rows.failingCheckNamesAt({ repo: repository, commit: "a".repeat(40), run: refused }),
    checkRunSummariesAt: () => rows.checkRunSummariesAt({ repo: repository, commit: "a".repeat(40), run: refused }), mergeGroupRunsOf: () => rows.mergeGroupRunsOf({ repo: repository, withConclusion: true, run: refused }),
    jobsOfMergeGroupRun: () => rows.jobsOfMergeGroupRun({ repo: repository, runId: 1, run: refused }), actionsJobOf: () => rows.actionsJobOf({ repo: repository, jobId: "1", run: refused }), openRowsOf: () => rows.openRowsOf({ limit: 10, fields: "number", run: refused }),
    labelNamesWithPrefix: () => rows.labelNamesWithPrefix({ prefix: "x:", run: refused }), closedClaimedRowsOf: () => rows.closedClaimedRowsOf({ repo: repository, numbers: [1], claimLabel: "x", run: refused }),
    commentBodiesOfRow: () => rows.commentBodiesOfRow({ number: 1, run: refused }), recentlyClosedRowsOf: () => rows.recentlyClosedRowsOf({ limit: 10, run: refused }),
    closedRowsCarryingLabels: () => rows.closedRowsCarryingLabels({ names: ["x"], kind: "issues", run: refused }),
  };
}

function refusedWorkGateAnswersAreNull(rows: CodeHostRows, repository: string): void {
  expect(rows.rowStateAndNewestComment({ repo: repository, number: 1, run: refused }) === null && rows.tagExistsOn({ repo: repository, tag: "v1", run: refused }) === null && rows.newestCommentsOf({ repo: repository, numbers: [1], last: 1, run: refused }) === null,
    "a row's state and newest comment, a tag and a list of newest comments that could not be read are null: null is never 'no comment' or 'no tag'");
  const contexts = rows.readRequiredContexts({ run: refused });
  expect(contexts.contexts === null && isString(contexts.diagnosis) && contexts.diagnosis !== "", "the required checks that could not be read are null with the report of why: null is never 'nothing blocks'");
}
