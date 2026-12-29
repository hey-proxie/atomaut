/**
 * The floor under a board read: every open ready row is among the items with a Status, or the snapshot is refused.
 */

import type { GhRun } from "../../board-data/checkout-commands.types.ts";
import { readTouchedItems } from "../touched-item-reading.ts";
import type { BoardItem } from "../touched-item-reading.types.ts";
import { missingStatusRefusal } from "./missing-status-refusal.ts";
import type { AbsentRowsClassification, AbsentRowsRead, ReadyRowsMissingStatus, UnaccountedReadyRowsOptions } from "./ready-row-floor.types.ts";

/**
 * Runs the floor and its classification, so `fetchBoardItems` reads as its narrative. The discriminating read happens only when there is something to discriminate, so a clean snapshot costs the same calls as before.
 *
 * @param items the board's items as the page returned them
 * @param readyNumbers the numbers the ready query returned
 * @param dependencies the discriminating read's seams
 * @param dependencies.run how an absent ready row's issue is read
 * @param dependencies.readTouched how a touched issue is read
 * @param dependencies.excludeIssueNumber the issue number kept out of the floor
 */
export function refuseUnaccountedReadyRows(items: BoardItem[], readyNumbers: number[], { run, readTouched, excludeIssueNumber }: UnaccountedReadyRowsOptions) {
  const { absentFromItems, boardedWithoutStatus } =
    readyRowsMissingStatus(items, readyNumbers, excludeIssueNumber);
  const refusal = missingStatusRefusal({
    ...classifyAbsentReadyRows(absentFromItems, { request: run, readTouched }),
    boardedWithoutStatus,
  });
  if (refusal !== null) throw new Error(refusal);
}

/**
 * The floor's population check: a ready row absent from the items connection, or present with no Status. `fieldValues` carries no `totalCount`, so nothing inside one response can prove GitHub did not narrow it to fit a budget shared with the other items in the page; only an independently derived population can catch that.
 * A row's own Status-setting call passes its issue as `excludeIssueNumber`, because that row is the reason the call exists, not evidence of neglect; only that one issue is excluded, never a class.
 * The two causes come back separately: only a row present with no Status is evidence about `fieldValues`, and `classifyAbsentReadyRows` decides which of the absent ones are off the board.
 *
 * @param items the board's items
 * @param readyIssueNumbers the open ready issue numbers
 * @param excludeIssueNumber the issue whose own Status this call is fixing, or null to exclude nothing
 * @returns `absentFromItems` is every ready row the items connection did not carry; `boardedWithoutStatus` is every ready row it carried with no Status
 */
export function readyRowsMissingStatus(items: BoardItem[], readyIssueNumbers: number[], excludeIssueNumber: number | null = null): ReadyRowsMissingStatus {
  const statusByNumber = new Map(
    items.filter((i) => i.number !== null).map((i) => [i.number, i.status]));
  const absentFromItems: number[] = [];
  const boardedWithoutStatus: number[] = [];
  for (const issueNumber of readyIssueNumbers) {
    if (issueNumber === excludeIssueNumber) continue;
    if (!statusByNumber.has(issueNumber)) absentFromItems.push(issueNumber);
    else if ((statusByNumber.get(issueNumber) ?? null) === null) boardedWithoutStatus.push(issueNumber);
  }
  return { absentFromItems, boardedWithoutStatus };
}

/**
 * One request per absent row, and only on the refusal path, so a clean snapshot costs nothing. `readTouchedItems` is the same per-issue read a scoped mutation already makes, so there is no second way of asking. It names the Project in its request, so an item on some other project cannot fool it, and it refuses a list shorter than its own `totalCount` rather than reading it as off the board.
 * A failed read is `undecided`, loudly, never one arm or the other, and both arms still refuse: the read only says which cause to name.
 *
 * @param absentFromItems the ready rows the items connection did not carry
 * @param dependencies the discriminating read
 * @param dependencies.request runs a `gh` request and returns its output
 * @param dependencies.readTouched the per-issue read
 * @returns the rows off the board, the rows on the board but not yet enumerated, and the rows the read could not decide, with the reason it failed
 */
export function classifyAbsentReadyRows(absentFromItems: number[], { request, readTouched = readTouchedItems }: AbsentRowsRead): AbsentRowsClassification {
  if (absentFromItems.length === 0) return noAbsentRows();
  return readAbsentRows(absentFromItems, request, readTouched);
}

function readAbsentRows(absentFromItems: number[], request: GhRun, readTouched: typeof readTouchedItems): AbsentRowsClassification {
  try {
    const { items, notOnBoard } = readTouched(absentFromItems, { request });
    return {
      ...noAbsentRows(),
      offBoard: notOnBoard,
      boardedButNotEnumerated: (items.map((i) => i.number).filter((n) => n !== null) as number[]),
    };
  } catch (error) {
    return { ...noAbsentRows(), undecided: absentFromItems, undecidedReason: (error as Error).message };
  }
}

function noAbsentRows(): AbsentRowsClassification {
  return { offBoard: [], boardedButNotEnumerated: [], undecided: [], undecidedReason: null };
}
