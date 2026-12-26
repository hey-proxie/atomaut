import type { writeStandIn } from "../row-claim/lane-stand-in.ts";

/** A seat as the live roster lists it, with its status. */
export type LiveSeat = { label: string; status: string; };
/** The arguments a lane test's drive takes: the row's path and body, the live seats, and the seams it passes in. */
export type LaneFixture = { path: string; body?: string; live?: LiveSeat[]; enabled?: boolean; write?: typeof writeStandIn; refuseClaim?: boolean; };
/** An order with the brief role its seat is sent to read. */
export type BriefedOrder = { briefRole: string; };
