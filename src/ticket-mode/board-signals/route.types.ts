import type { BoardSignal } from "./store.ts";

/** What the route answers: the board's clock as it read them, and every source's signals. */
export type BoardSignalsView = Readonly<{ at: number; signals: readonly BoardSignal[] }>;

/** What the route needs of the board: where its state is, and its clock. */
export type BoardSignalsBoard = Readonly<{ stateDir: string; now: () => number }>;
