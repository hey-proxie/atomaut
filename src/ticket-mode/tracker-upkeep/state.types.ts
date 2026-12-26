import type { TrackerUpkeep } from "./index.types.ts";
/** The tracker's refusal of a new ticket: when (ms), and the first line of its words. */
export type Refusal = Readonly<{ at: number; message: string }>;

/** When tickets closed (ms), by their key. */
export type ClosedAt = Readonly<Record<string, number>>;

/** A change to the upkeep record, answering the changed record. */
export type UpkeepChange = (upkeep: TrackerUpkeep) => TrackerUpkeep;
