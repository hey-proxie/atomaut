import type { chainBoard } from "./chain.test.support.ts";

/** The board `chainBoard` makes, which a replay lends to its `between` step. */
export type ChainBoardOf = ReturnType<typeof chainBoard>;

/** What a replay's `between` step does to the board before each later generation runs. */
export type BetweenStep = (made: ChainBoardOf) => void;
