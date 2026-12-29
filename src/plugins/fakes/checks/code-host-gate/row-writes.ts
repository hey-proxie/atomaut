/** The gate's writes to rows, pull requests and the board. */

import type { CodeHostRows } from "../../../contracts/code-host-rows.types.ts";
import type { FakeRow, FakeRowsWorld } from "../../code-host-rows.ts";
import { iso, rowOf } from "./gate-world.ts";

const commentOf = (world: FakeRowsWorld, row: FakeRow, body: string): void => {
  row.comments.push({ id: world.takeCommentId(), body, createdAt: iso(world) });
};

/**
 * The writes to rows, pull requests and the board the gate makes.
 * @param world the world the writes change
 */
export function rowWrites(world: FakeRowsWorld): Pick<CodeHostRows, "commentOnRow" | "addLabelToRow" | "removeLabelFromRow" | "setRowBody" | "ensureLabel" | "fileLabelledRow" | "addLabelToRowByApi" | "markPullReady" | "addRowToProject" | "setProjectStatus"> {
  return {
    ...labelWriteOperations(world),
    ...rowTextWriteOperations(world),
    ...pullReadyOperation(world),
    ...boardWriteOperations(world),
  };
}

function labelWriteOperations(world: FakeRowsWorld): Pick<CodeHostRows, "addLabelToRow" | "removeLabelFromRow" | "addLabelToRowByApi" | "ensureLabel"> {
  return {
    addLabelToRow: ({ number, label }) => labelRow(world, number, label),
    removeLabelFromRow: ({ number, label }) => {
      const row = rowOf(world, number);
      row.labels = row.labels.filter((existing) => existing !== label);
    },
    addLabelToRowByApi: ({ number, label }) => labelRow(world, number, label),
    ensureLabel: ({ name }) => { if (!world.labelsCreated.includes(name)) world.labelsCreated.push(name); },
  };
}

function labelRow(world: FakeRowsWorld, number: number | string, label: string): void {
  const row = rowOf(world, number);
  if (!row.labels.includes(label)) row.labels.push(label);
}

function rowTextWriteOperations(world: FakeRowsWorld): Pick<CodeHostRows, "commentOnRow" | "setRowBody" | "fileLabelledRow"> {
  return {
    commentOnRow: ({ number, body }) => commentOf(world, rowOf(world, number), body),
    setRowBody: ({ number, body }) => { rowOf(world, number).body = body; },
    fileLabelledRow: ({ title, label, body }) => {
      const number = world.takeNumber();
      world.rows.set(number, { number, title, body, state: "OPEN", labels: [label], createdAt: iso(world), closedAt: null, comments: [], blockedBy: [], onBoard: false, boardStatus: null });
      return `https://github.com/${world.repo}/issues/${number}\n`;
    },
  };
}

function pullReadyOperation(world: FakeRowsWorld): Pick<CodeHostRows, "markPullReady"> {
  return {
    markPullReady: ({ number, repo: repository = "" }) => {
      const pull = world.pulls.get(Number(number));
      if (pull === undefined) throw new Error(`the fake holds no pull request #${number}`);
      world.calls.push(`markPullReady ${repository}#${number}`);
      pull.isDraft = false;
    },
  };
}

function boardWriteOperations(world: FakeRowsWorld): Pick<CodeHostRows, "addRowToProject" | "setProjectStatus"> {
  return {
    addRowToProject: ({ url }) => { rowOf(world, Number(/(\d+)$/.exec(url)?.[1])).onBoard = true; },
    setProjectStatus: ({ url, status }) => {
      const row = rowOf(world, Number(/(\d+)$/.exec(url)?.[1]));
      if (!row.onBoard) throw new Error(`the fake refuses a Status for #${row.number}: it is not an item of the project`);
      row.boardStatus = status;
    },
  };
}
