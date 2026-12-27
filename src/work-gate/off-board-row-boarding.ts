/**
 * The gate boards a row that is off Project 1 when its one state label names a Status: the write goes through the ticket port, then the row says so. The rows it
 * cannot board stay in the order, which is how `product-manager` is still woken for them (agent-org#490).
 */
import { PROJECT_NUMBER, PROJECT_OWNER } from "../board/board-snapshot-scope.ts";
import { withBoardSnapshot } from "../board/board-snapshot.ts";
import type { TicketPort } from "../ticket-port/port.types.ts";
import { githubTicketAdapter } from "../ticket-port/github-adapter.ts";
import { rows } from "../plugins/rows.ts";
import { defaultRun } from "./reads/read-memo-and-exit.ts";

/** agent-org#490: where the switch for `settleOffBoardRows` is read; `off` restores the order as it was. */
export const ROW_OFF_BOARD_SWITCH_ENV = "A11IGN_ROW_OFF_BOARD_BY_GATE";

/**
 * The ticket port of the repository `scope` names, for a write that BOARDS: the adapter's own `changeState` sets the Status with `project item-edit`, which refuses a row that
 * is not an item of the project, so this one adds the item first (`row-file`'s order: `item-add`, then the Status). The Status move keeps the board snapshot guard
 * (#399, #1275) scoped to the one row, as `moveProjectStatus` does for a claim, so a refused snapshot refuses the move and the add before it.
 */
export const boardingPortOf = (scope: string): TicketPort => githubTicketAdapter({ run: defaultRun, scope, moveStatus: (id, statusName) => {
  const url = `https://github.com/${scope}/issues/${id}`;
  withBoardSnapshot(() => addRowAtStatus(url, statusName), { run: defaultRun, log: (line) => process.stderr.write(`${line}\n`), excludeIssueNumber: id, touches: id });
} });

function addRowAtStatus(url: string, statusName: string): void {
  rows().addRowToProject({ owner: PROJECT_OWNER, projectNumber: PROJECT_NUMBER, url, run: defaultRun });
  setStatusOfAddedRow(url, statusName);
}

function setStatusOfAddedRow(url: string, statusName: string): void {
  try {
    rows().setProjectStatus({ owner: PROJECT_OWNER, projectNumber: PROJECT_NUMBER, url, status: statusName, run: defaultRun });
  } catch (error) {
    throw new Error(`the row was ADDED to Project ${PROJECT_NUMBER} but its Status could not be set (${String((error as any)?.message ?? error).split("\n", 1)[0].slice(0, 120)}); it is on the board with no Status`, { cause: error });
  }
}
