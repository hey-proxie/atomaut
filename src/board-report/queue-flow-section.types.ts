import type { flowReadings } from "./queue-flow-readings.ts";

/** The latency reading of the flow readings: unread with its reason, or read with the claim waits. */
export type Latency = ReturnType<typeof flowReadings>["latency"];

/** The listing's oldest row and the per-day counts, which the cap note is worded from. */
export type CapNoteInput = { oldestListed: string | null; perDay: { day: string; }[]; };

/** What the flow section reads of the edition's facts. */
export type FlowFacts = { flow: ReturnType<typeof flowReadings> };
