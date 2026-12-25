import type { PressureRead } from "../../ticket-mode/board-routes/host-route.types.ts";
import type { CheckIn } from "./check-in-record.types.ts";
import type { CheckInReads } from "./check-in-reads.types.ts";

/** What the words are made from. */
export type Said = Readonly<{ record: CheckIn; reads: CheckInReads; now: number }>;

/** A pressure reading that names its state, as the stalled words take it. */
export type PressureWithState = Extract<PressureRead, Readonly<{ state: string }>>;
