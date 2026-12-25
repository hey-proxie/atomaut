// @ts-check
/** The types of the board-load items: an item without the time it began, and the words a stall of the host is named by. */
import type { BoardSignal } from "../board-signals/store.types.ts";

/** An item without the time it began, which the sweep keeps while it stands. */
export type Found = Omit<BoardSignal, "since">;

/** How a stall of the host is named in an item: what it stalled, and what the board made of it. */
export type StallWords = Readonly<{ stalled: string; made: string }>;
