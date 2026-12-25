import type { LaneStandIn } from "./index.types.ts";

/** The seams `laneReason` takes: the live roster, the routed pool, the lane prefix, and the stand-in records with their row and time. */
export type LaneDeps = { liveSessions?: readonly string[]; pool?: readonly string[]; lanePrefix?: string; standIns?: readonly LaneStandIn[]; row?: number; now?: number };

/** The instance asking for a row: whether it is a spare, and every row it holds or has held. */
export type OneRowInstance = { spare: boolean; rows: readonly number[]; };
