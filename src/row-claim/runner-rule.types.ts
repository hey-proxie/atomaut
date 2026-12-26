import type { LaneStandIn } from "./index.types.ts";

/** The seams `laneReason` takes: the live roster, the routed pool, the lane prefix, and the stand-in records with their row and time. */
// eslint-disable-next-line unicorn/name-replacements -- The exported name LaneDeps is part of the sha256 text pinned by serve-by-run.test.ts (laneReason), and that test expectation must not change.
export type LaneDeps = { liveSessions?: readonly string[]; pool?: readonly string[]; lanePrefix?: string; standIns?: readonly LaneStandIn[]; row?: number; now?: number };

/** The instance asking for a row: whether it is a spare, and every row it holds or has held. */
export type OneRowInstance = { spare: boolean; rows: readonly number[]; };
