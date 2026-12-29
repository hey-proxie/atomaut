/**
 * The words a snapshot is refused with when a ready row is not accounted for, one line per cause.
 */

import { READY_LABEL } from "../../claims/claim-labels.ts";
import { PROJECT_NUMBER } from "../board-project.ts";
import type { MissingStatusCauses } from "./missing-status-refusal.types.ts";

/**
 * The refusal, one line per cause, or null when every ready row is accounted for. It names each cause it actually found and no cause it did not: one sentence covering three populations once read as reassurance over the one that was a real board defect.
 *
 * @param causes the ready rows each cause accounts for
 * @param causes.offBoard rows with no item on the Project at all
 * @param causes.boardedButNotEnumerated rows on the Project that the items connection did not yet enumerate
 * @param causes.boardedWithoutStatus rows the items connection carried with no Status
 * @param causes.undecided rows the discriminating read could not classify
 * @param causes.undecidedReason why that read failed, or null
 * @returns the refusal text, or null
 */
export function missingStatusRefusal(causes: MissingStatusCauses): string | null {
  const { offBoard, boardedButNotEnumerated, boardedWithoutStatus, undecided } = causes;
  const total = offBoard.length + boardedButNotEnumerated.length + boardedWithoutStatus.length
    + undecided.length;
  if (total === 0) return null;
  return [refusalHeaderLine(total), offBoardLine(offBoard), boardedNotEnumeratedLine(boardedButNotEnumerated),
    boardedWithoutStatusLine(boardedWithoutStatus), undecidedLine(causes)]
    .filter((line): line is string => line !== null).join("\n");
}

function refusalHeaderLine(total: number): string {
  return `board-snapshot: ${total} open ${READY_LABEL} row(s) are not accounted for by this `
    + "snapshot -- refusing to report it as complete.";
}

function offBoardLine(offBoard: number[]): string | null {
  if (offBoard.length === 0) return null;
  return `  OFF THE BOARD -- THE BOARD IS WRONG, NOT THIS READ: ${numberList(offBoard)} have no item `
    + `on Project ${PROJECT_NUMBER} at all, so every board read has been blind to them for as long as `
    + "they have existed. Repair is on the BOARD (#2157).";
}

function boardedNotEnumeratedLine(boardedButNotEnumerated: number[]): string | null {
  if (boardedButNotEnumerated.length === 0) return null;
  return `  ON THE BOARD, NOT YET IN THIS QUERY'S PAGES -- THE READ IS SHORT: `
    + `${numberList(boardedButNotEnumerated)} are items on Project ${PROJECT_NUMBER} by their own `
    + "per-issue read, and GitHub's project index had not enumerated them here yet (#2157: measured at "
    + "about 25 minutes behind the write, variable). Nothing to repair -- read again.";
}

function boardedWithoutStatusLine(boardedWithoutStatus: number[]): string | null {
  if (boardedWithoutStatus.length === 0) return null;
  return `  IN THIS READ WITH NO STATUS -- THE READ IS SHORT: ${numberList(boardedWithoutStatus)} `
    + "came back as items with no Status (#747: fieldValues has no totalCount to check itself, so this "
    + "is read against an independent population instead).";
}

function undecidedLine({ undecided, undecidedReason }: MissingStatusCauses): string | null {
  if (undecided.length === 0) return null;
  return `  CANNOT TELL off-board from short-read: ${numberList(undecided)} are absent from this `
    + `read and the per-issue read that would say which was refused -- ${undecidedReason}`;
}

function numberList(numbers: number[]) {
  return `#${numbers.join(", #")}`;
}
