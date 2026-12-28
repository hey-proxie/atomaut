import type { PoolContext } from "../pool/pool-context.types.ts";
import type { Look } from "./figures.types.ts";

/** What a board has seen: the time its idle ends count from, the ones it logged, the last look, and whether its last send failed. */
export type Seen = { from: number; logged: Set<string>; last?: Look; isUnsent: boolean };

/** One send of the slot figures: the board, its slot folder, the store, and what the board has seen. */
export type SlotStore = Readonly<{ context: PoolContext; directory: string; metrics: string; own: Seen }>;
