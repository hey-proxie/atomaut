import type { Entry, OperatorState } from "./index.types.ts";

/** How a run's `result` ended and what it cost, and, when it ended `ok`, the answer's entries. */
export type Reading = Readonly<{ state: OperatorState; costUsd: number; entries: readonly Entry[] }>;

/** What the reply of a run came to: its entries, or the state that ended it without any. */
export type Read = Readonly<{ state: "ok"; entries: readonly Entry[] }> | Readonly<{ state: Exclude<OperatorState, "ok" | "asking"> }>;

/** The answer: its entries. */
export type Answer = Readonly<{ actions: readonly Entry[] }>;
