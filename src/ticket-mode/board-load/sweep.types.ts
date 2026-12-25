// @ts-check
/** The types of the board-load sweep's test: a case of a board's load and the targets it lists, and the state a board stands in. */
import type { BoardLoadView } from "./board-load.types.ts";

/** A case of a board's load, with the targets that are listed for it. */
export type LoadCase = { name: string; load: BoardLoadView; targets: string[] };

/** The state a board stands in: its load, if it measures itself, and the clock (ms). */
export type LoadState = { load: BoardLoadView | undefined; now: number };
