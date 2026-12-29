/** What a refused run must do to the reads and writes of wake. */

import type { CodeHostRows } from "../../../contracts/code-host-rows.types.ts";
import { doesThrow, refused, withRunRows } from "../../rows-support.ts";
import type { Subject } from "../../rows-support.types.ts";
import { expect } from "../../suite.ts";
import type { Conditional } from "../../suite.types.ts";
import type { RowsCall } from "../rows-checks.types.ts";

export const WAKE_CHECKS: Readonly<Record<string, Conditional<Subject>>> = {
  "a read the rows could not make for wake throws or answers null, never an empty answer": withRunRows("no refused read is asked", ({ rows, probe }) => {
    const { repository } = probe;
    const reads = wakeReads(rows, repository);
    for (const [name, read] of Object.entries(reads)) expect(doesThrow(read), `${name} must throw when the read is refused: a read that could not be made is never an empty answer`);
  }),
  "a write the rows could not make for wake throws, so no caller reads it as done": withRunRows("no refused write is asked", ({ rows, probe }) => {
    const { repository } = probe;
    const writes: Record<string, RowsCall> = {
      closeHomeRowWithComment: () => rows.closeHomeRowWithComment({ number: 1, comment: "c", run: refused }), fileRowWithLabels: () => rows.fileRowWithLabels({ title: "t", body: "b", labels: ["x"], run: refused }),
    };
    for (const [name, write] of Object.entries(writes)) expect(doesThrow(write), `${name} must throw when the write is refused`);
    void repository;
  }),
};

function wakeReads(rows: CodeHostRows, repository: string): Record<string, RowsCall> {
  return {
    titleAndCommentsOf: () => rows.titleAndCommentsOf({ repo: repository, number: 1, run: refused }), labelNamesOfRow: () => rows.labelNamesOfRow({ repo: repository, number: 1, run: refused }),
    rowStateOf: () => rows.rowStateOf({ number: 1, repo: repository, run: refused }), labelsBodyTitleOf: () => rows.labelsBodyTitleOf({ repo: repository, number: 1, run: refused }),
    lastLabelEventOf: () => rows.lastLabelEventOf({ number: 1, label: "x", run: refused }), markedCommentsOf: () => rows.markedCommentsOf({ number: 1, marker: "m", run: refused }),
    isPullQueued: () => rows.isPullQueued({ repo: repository, number: 1, run: refused }), pullStateWordOf: () => rows.pullStateWordOf({ repo: repository, number: 1, run: refused }),
    issueStateAndLabelsOf: () => rows.issueStateAndLabelsOf({ repo: repository, number: 1, run: refused }),
    firstCommentTimeStartingWith: () => rows.firstCommentTimeStartingWith({ repo: repository, number: 1, prefix: "p", pageSize: 10, run: refused }), readRestJson: () => rows.readRestJson({ args: ["x"], run: refused }),
  };
}
