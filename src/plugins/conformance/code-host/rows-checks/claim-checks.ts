/** What a refused run must do to the reads and writes of a claim, of its rules, and of the other claim and row files. */

import { doesThrow, refused, withRunRows } from "../../rows-support.ts";
import type { Subject } from "../../rows-support.types.ts";
import { expect } from "../../suite.ts";
import type { Conditional } from "../../suite.types.ts";
import type { RowsCall } from "../rows-checks.types.ts";

export const CLAIM_CHECKS: Readonly<Record<string, Conditional<Subject>>> = {
  "a read the rows could not make for the claim throws or answers null, never an empty answer": withRunRows("no refused read is asked", ({ rows, probe }) => {
    const { repository } = probe;
    const reads: Record<string, RowsCall> = {
      readRestRow: () => rows.readRestRow({ repo: repository, number: 1, run: refused }), readRestComments: () => rows.readRestComments({ repo: repository, number: 1, run: refused }),
    };
    for (const [name, read] of Object.entries(reads)) expect(doesThrow(read), `${name} must throw when the read is refused: a read that could not be made is never an empty answer`);
    void repository;
  }),
  "a write the rows could not make for the claim throws, so no caller reads it as done": withRunRows("no refused write is asked", ({ rows, probe }) => {
    const { repository } = probe;
    const writes: Record<string, RowsCall> = {
      setRowLabels: () => rows.setRowLabels({ repo: repository, number: 1, labels: ["x"], run: refused }),
      editRowLabels: () => rows.editRowLabels({ repo: repository, number: 1, remove: ["x"], add: [], run: refused }),
    };
    for (const [name, write] of Object.entries(writes)) expect(doesThrow(write), `${name} must throw when the write is refused`);
    void repository;
  }),
};

export const CLAIM_RULE_AND_FILE_CHECKS: Readonly<Record<string, Conditional<Subject>>> = {
  "a read the rows could not make for the claim's rules throws or answers null, never an empty answer": withRunRows("no refused read is asked", ({ rows, probe }) => {
    const { repository } = probe;
    const reads: Record<string, RowsCall> = {
      blockedByOf: () => rows.blockedByOf({ repo: repository, number: 1, run: refused }), bodyAndLabelsOf: () => rows.bodyAndLabelsOf({ repo: repository, number: 1, run: refused }), rowShapeFactsOf: () => rows.rowShapeFactsOf({ repo: repository, number: 1, run: refused }),
      hasRowLabel: () => rows.hasRowLabel({ repo: repository, number: 1, label: "x", run: refused }), openPullReviewsOf: () => rows.openPullReviewsOf({ repo: repository, limit: 10, run: refused }),
      commitsOfPull: () => rows.commitsOfPull({ repo: repository, number: 1, run: refused }), closingPullsOf: () => rows.closingPullsOf({ repo: repository, number: 1, run: refused }),
      crossReferencingPullsOf: () => rows.crossReferencingPullsOf({ repo: repository, number: 1, run: refused }), changedPathsOfPull: () => rows.changedPathsOfPull({ repo: repository, number: 1, run: refused }),
      openPullsWithFilesOf: () => rows.openPullsWithFilesOf({ repo: repository, run: refused }), pullFilePathsOf: () => rows.pullFilePathsOf({ repo: repository, number: 1, run: refused }),
    };
    for (const [name, read] of Object.entries(reads)) expect(doesThrow(read), `${name} must throw when the read is refused: a read that could not be made is never an empty answer`);
    expect(rows.compareShaWithMain({ repo: repository, sha: "a".repeat(40), run: refused }) === null, "a compare that could not be made is null: null is never 'nothing changed'");
  }),
  "a write the rows could not make for the claim's rules throws, so no caller reads it as done": withRunRows("no refused write is asked", ({ rows, probe }) => {
    const { repository } = probe;
    const writes: Record<string, RowsCall> = {
      ensureLabelIn: () => rows.ensureLabelIn({ repo: repository, name: "x", run: refused }), addLabelToRowIn: () => rows.addLabelToRowIn({ repo: repository, number: 1, label: "x", run: refused }),
    };
    for (const [name, write] of Object.entries(writes)) expect(doesThrow(write), `${name} must throw when the write is refused`);
  }),
  "a read the rows could not make for the other claim and row files throws or answers null, never an empty answer": withRunRows("no refused read is asked", ({ rows, probe }) => {
    const { repository } = probe;
    const reads: Record<string, RowsCall> = {
      labelEventsOf: () => rows.labelEventsOf({ repo: repository, row: 1, run: refused }), closingTimelineTextOf: () => rows.closingTimelineTextOf({ repo: repository, number: 1, run: refused }),
      closedRowListingTextOf: () => rows.closedRowListingTextOf({ repo: repository, limit: 10, run: refused }), labelEventLogTextOf: () => rows.labelEventLogTextOf({ repo: repository, run: refused }),
      pullStatesOf: () => rows.pullStatesOf({ repo: repository, limit: 10, run: refused }), pullStatesOfBranchIn: () => rows.pullStatesOfBranchIn({ repo: repository, branch: "b", run: refused }),
      rowFactsIn: () => rows.rowFactsIn({ repo: repository, number: 1, run: refused }), openRestListingOf: () => rows.openRestListingOf({ repo: repository, kind: "issues", run: refused }), rowBodyIn: () => rows.rowBodyIn({ repo: repository, number: 1, run: refused }),
    };
    for (const [name, read] of Object.entries(reads)) expect(doesThrow(read), `${name} must throw when the read is refused: a read that could not be made is never an empty answer`);
  }),
  "a write the rows could not make for the other claim and row files throws, so no caller reads it as done": withRunRows("no refused write is asked", ({ rows, probe }) => {
    const { repository } = probe;
    const writes: Record<string, RowsCall> = {
      removeLabelsFromRow: () => rows.removeLabelsFromRow({ repo: repository, number: 1, labels: ["x"], run: refused }),
    };
    for (const [name, write] of Object.entries(writes)) expect(doesThrow(write), `${name} must throw when the write is refused`);
  }),
};
