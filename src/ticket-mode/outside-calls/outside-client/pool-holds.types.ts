import type { PoolHold } from "../outside-client.types.ts";

/** A hold as its pool keeps it: also which refusal in a row set it. */
export type Held = PoolHold & Readonly<{ inARow: number }>;

/** The time a limit is met, and which refusal in a row it is. */
export type InARow = Readonly<{ now: number; inARow: number }>;
