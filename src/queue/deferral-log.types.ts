import type { appendFileSync } from "node:fs";

/** A deferral that ended. `endMs` is the tick that noticed the end, at most one tick late, because the gate has no clock between ticks. `delivered` means the ledger holds the key at or after the start; `gone` means it left `wake-deferred` with no delivery. */
export type EndedDeferral = { key: string, startMs: number, endMs: number, how: "delivered" | "gone" };

/** One delivery in the ledger: the key it delivered, and when. */
export type DeliveryRead = { at: number; key: string; };

/** The two readings of `wake-deferred`, the ledger's deliveries (read only when a span ended), and the tick's time. */
export type EndedDeferralsInput = { previous: Map<string, number>; current: Map<string, number>; deliveries: () => DeliveryRead[]; now: number; };

/** The inputs of recording the spans that ended: the log file, the two readings, the ledger's deliveries, the tick's time, and the writer. */
export type RecordEndedDeferralsInput = EndedDeferralsInput & { logPath: string; append?: typeof appendFileSync; };

/** The body of a test that runs in its own scratch directory. */
export type TemporaryBody = (directory: string) => void;
