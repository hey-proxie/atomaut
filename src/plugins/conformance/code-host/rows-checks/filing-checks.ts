/** What a refused run must do to the reads and writes of the filing of rows. */

import type { CodeHostRows } from "../../../contracts/code-host-rows.types.ts";
import { doesThrow, refused, withRunRows } from "../../rows-support.ts";
import type { Subject } from "../../rows-support.types.ts";
import { expect, isString } from "../../suite.ts";
import type { Conditional } from "../../suite.types.ts";
import type { RowsCall } from "../rows-checks.types.ts";

export const FILING_CHECKS: Readonly<Record<string, Conditional<Subject>>> = {
  "a read the rows could not make for the filing of rows throws or answers null, never an empty answer": withRunRows("no refused read is asked", ({ rows, probe }) => {
    const { repository } = probe;
    const reads = filingReads(rows, repository);
    for (const [name, read] of Object.entries(reads)) expect(doesThrow(read), `${name} must throw when the read is refused: a read that could not be made is never an empty answer`);
    refusedBlockerAndRunnerAnswers(rows, repository);
  }),
  "a write the rows could not make for the filing of rows throws, so no caller reads it as done": withRunRows("no refused write is asked", ({ rows, probe }) => {
    const { repository } = probe;
    const writes: Record<string, RowsCall> = {
      setBoardItemOption: () => rows.setBoardItemOption({ itemId: "i", projectId: "p", fieldId: "f", optionId: "o", run: refused }), fileRowFromArguments: () => rows.fileRowFromArguments({ argv: ["--title", "t"], run: refused }),
      addLabelsToRowIn: () => rows.addLabelsToRowIn({ repo: repository, number: 1, labels: ["x"], run: refused }),
    };
    for (const [name, write] of Object.entries(writes)) expect(doesThrow(write), `${name} must throw when the write is refused`);
    void repository;
  }),
};

function filingReads(rows: CodeHostRows, repository: string): Record<string, RowsCall> {
  return {
    newestOpenRowsText: () => rows.newestOpenRowsText({ repo: repository, limit: 10, run: refused }), milestonesOf: () => rows.milestonesOf({ repo: repository, run: refused }), milestoneTitlesOf: () => rows.milestoneTitlesOf({ repo: repository, run: refused }),
    bodyTextOfRowIn: () => rows.bodyTextOfRowIn({ repo: repository, number: 1, run: refused }), milestoneTitleOfRow: () => rows.milestoneTitleOfRow({ repo: repository, number: 1, run: refused }),
    roadmapItemsOf: () => rows.roadmapItemsOf({ repo: repository, number: 1, field: "Roadmap", run: refused }), roadmapFieldOf: () => rows.roadmapFieldOf({ owner: "o", boardNumber: 1, field: "Roadmap", run: refused }),
  };
}

function refusedBlockerAndRunnerAnswers(rows: CodeHostRows, repository: string): void {
  expect(rows.blockerRowOf({ number: 1, repo: repository, run: refused }) === null, "a blocker that could not be read is null: an unreadable blocker is an unknown, never an umbrella");
  let seen = undefined as [string, string[]] | undefined;
  const answer = rows.argumentsRunOf((program, arguments_) => {
    seen = [program, arguments_];
    return "ok";
  })(["x", "y"]);
  expect(answer === "ok" && seen !== undefined && isString(seen[0]) && seen[0] !== "" && JSON.stringify(seen[1]) === '["x","y"]', "the runner made of a program runner must hand it the code host's program and the arguments, unchanged");
}
