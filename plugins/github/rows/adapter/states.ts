/** The port's states, as the state labels and the board Status that carry them. */

import type { RowsHelpers } from "../../../../src/plugins/contracts/code-host-rows/record-shapes.types.ts";
import type { TicketState } from "../../../../src/ticket-port/port.types.ts";
import type { IssueNode, StateTables, Vocab } from "../adapter.types.ts";

const PARKED = "parked";

/** The board Status each state is written as. `null` is a state the board has no option the code writes today (`board-status-health.ts`'s `WRITTEN_STATUSES`). */
export const STATUS_OF: Readonly<Record<TicketState, string | null>> = Object.freeze({
  backlog: "Backlog", ready: "Ready", "in-progress": "In progress", "in-review": null, done: "Done", parked: null,
});
const STATE_OF_STATUS = new Map<string, TicketState>([["Backlog", "backlog"], ["Ready", "ready"], ["In progress", "in-progress"],
  ["In review", "in-review"], ["Done", "done"], ["Parked", "parked"]]);
export const labelsOf = (node: IssueNode): string[] => (node?.labels?.nodes ?? []).map((label) => String(label?.name));
export const statusOf = (node: IssueNode, boardNumber: number): string | null => {
  const item = (node?.projectItems?.nodes ?? []).find((n) => n?.project?.number === boardNumber);
  return typeof item?.fieldValueByName?.name === "string" ? item.fieldValueByName.name : null;
};

/**
 * The state of an issue. Labels decide it and the board Status fills in: the labels are what the gate has always claimed on, so a disagreement reads as they say.
 * @param node the issue's node
 * @param vocab the project's vocabulary
 * @param vocab.tables the state labels, both ways
 * @param vocab.board the project's board
 */
export function stateOf(node: IssueNode, { tables, board }: Vocab): TicketState | null {
  if (node.state === "CLOSED") return "done";
  for (const label of labelsOf(node)) {
    const state = tables.stateOfLabel.get(label);
    if (state !== undefined) return state;
  }
  return STATE_OF_STATUS.get(statusOf(node, board.number) ?? "") ?? null;
}
/**
 * The state labels. `in-review` and `done` have none: a pull request and a merge are what they are, and the board Status says it.
 * @param labels the project's labels
 * @param labels.backlog the backlog label
 * @param labels.ready the ready label
 * @param labels.claim the label of the in-progress state
 */
export function stateTables({ backlog, ready, claim }: RowsHelpers["labels"]): StateTables {
  const stateLabel: Readonly<Partial<Record<TicketState, string>>> = Object.freeze({ backlog, ready, "in-progress": claim, parked: PARKED });
  return { stateLabel, stateOfLabel: new Map<string, TicketState>(Object.entries(stateLabel).map(([state, label]) => [label as string, state as TicketState])) };
}
