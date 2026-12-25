import type { Tally } from "./index.types.ts";

/** A standing seat's tally: its turns, and the share of them that were on rows. */
export type StandingSeatTally = Tally & { onRows: Tally; };
