import type { GhRunner } from "../../overlap/claim-b4-eligibility.types.ts";

/** The seams a lookup of rows or pull requests runs through: the `gh` runner and the tracker's repository. */
export type RowsLookupSeams = { run?: GhRunner; repo?: string; };

/** The state of the pull request that closes a row: its number, and whether it is open, merged or closed. */
export type ClosingPrRead = { number: number; state: "OPEN" | "MERGED" | "CLOSED"; };

/** The pull request that declares a delivery of a row, with the paths it changes. */
export type DeliveringPrRead = { number: number; state: "OPEN" | "MERGED" | "CLOSED"; changedPaths: string[]; };
