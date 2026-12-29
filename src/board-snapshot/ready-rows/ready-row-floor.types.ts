import type { GhRun } from "../../board-data/checkout-commands.types.ts";
import type { RowsRun } from "../../plugins/contracts/code-host-rows/record-shapes.types.ts";
import type { readTouchedItems } from "../touched-item-reading.ts";

/** The ready rows the items connection did not carry, and the ready rows it carried with no Status. */
export type ReadyRowsMissingStatus = { absentFromItems: number[]; boardedWithoutStatus: number[]; };

/** The options of the discriminating read for ready rows missing from the items: the gh call, the per-issue read, and the issue kept out. */
export type UnaccountedReadyRowsOptions = { run: RowsRun; readTouched: typeof readTouchedItems; excludeIssueNumber?: number; };

/** The per-issue read a classification makes: the gh call, and the read itself when a test replaces it. */
export type AbsentRowsRead = { request: GhRun; readTouched?: typeof readTouchedItems; };

/** How the ready rows absent from the items classify: off the board, on the board but not yet enumerated, or undecided, with the reason. */
export type AbsentRowsClassification = {
    offBoard: number[]; boardedButNotEnumerated: number[]; undecided: number[];
    undecidedReason: string | null;
};
