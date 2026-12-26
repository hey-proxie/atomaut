import type { HistoryFinding } from "../host/host-check-history.types.ts";

/** Something that fails the row: when it was read, and what the row says of it. */
export type Breach = Readonly<{ at: number; words: string }>;

/** An entry whose reading succeeded, with its findings. */
export type SuccessfulRead = Readonly<{ at: number; findings: readonly HistoryFinding[] }>;
