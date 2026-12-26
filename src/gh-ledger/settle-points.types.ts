import type { LedgerEntry } from "./index.types.ts";

/** The state `shareOne` threads through one account's counter-less lines: the ledger, the line being placed, and what is already claimed. */
export type SharePr = Readonly<{ out: LedgerEntry[]; index: number; before: Map<number, number>; pending: Map<number, number[]>; claimed: Set<number>; }>;

/** The state `placeMovement` needs to spread one reading's movement over the lines that wait for it. */
export type PlacePr = Readonly<{ out: LedgerEntry[]; index: number; gap: number[]; moved: number; }>;
