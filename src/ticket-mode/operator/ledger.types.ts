import type { ItemRef } from "./index.types.ts";

/** Which item, when and how far back a question about the ledger's memory of an item is asked: the item `ref`, the time `now` (ms) and `windowMs` before it. */
export type Lookback = Readonly<{ ref: ItemRef; now: number; windowMs: number }>;
