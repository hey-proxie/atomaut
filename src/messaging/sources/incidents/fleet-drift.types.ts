import type { DEFAULT_INCIDENT_CONFIG } from "./thresholds.ts";

/** One difference as control's `fleet:drift` records it, cut to what an announcement names: the box, the field, never an address. `carried` is a box that did not answer this hour. */
export type FleetDriftDifference = { box: string; field: string; has: string | null; wants: string; carried: boolean };

/**
 * `fleet-watch`'s mirror of control's hourly record (`runs/fleet-drift-mirror.json`), read: when the mirror was last written, and the record's own time, its
 * run of differences' start (`null` when there is none) and the facts an announcement needs. `unreadable` is true when the manifest could not be read, which
 * fails the check as a difference does. `reachable` of `total` boxes answered. `carryLost` names the boxes that did not answer and whose last known state the check
 * lost (its previous record existed and could not be read): they cannot be vouched for, so they fail the check too.
 */
export type FleetDriftReading = {
  readAt: number | string; checkedAt: number | string; firstSeenAt: number | string | null; unreadable: boolean; reachable: number; total: number;
  differences: FleetDriftDifference[]; carryLost: string[];
};

/** One time of the drift reading to hold to its age limits. */
export type FreshnessCheck = Readonly<{ label: string; at: number | string; now: number; config: typeof DEFAULT_INCIDENT_CONFIG }>;
