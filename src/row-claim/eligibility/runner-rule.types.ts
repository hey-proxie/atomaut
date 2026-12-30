import type { LaneStandIn } from "../index.types.ts";

/** The seams `laneReason` takes: the live roster, the routed pool, the lane prefix, and the stand-in records with their row and time. */
export type LaneDependencies = { liveSessions?: readonly string[]; pool?: readonly string[]; lanePrefix?: string; standIns?: readonly LaneStandIn[]; row?: number; now?: number };

/** What `laneReason` was given, with the lane prefix resolved. */
export type PrefixedLaneDependencies = LaneDependencies & { lanePrefix: string };

/** The instance asking for a row: whether it is a spare, and every row it holds or has held. */
export type OneRowInstance = { spare: boolean; rows: readonly number[]; };
