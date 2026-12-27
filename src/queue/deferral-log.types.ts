/** A deferral that ended. `endMs` is the tick that noticed the end, at most one tick late, because the gate has no clock between ticks. `delivered` means the ledger holds the key at or after the start; `gone` means it left `wake-deferred` with no delivery. */
export type EndedDeferral = { key: string, startMs: number, endMs: number, how: "delivered" | "gone" };
