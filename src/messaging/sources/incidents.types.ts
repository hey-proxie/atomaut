import type { RunAnswer } from "./answers.types.ts";
import type { FixRowReader } from "./stall.types.ts";
/**
 * `failed` is the unit's own failed state and `failedAt` when it entered it; `lastRecordAt` is when a tick last COMPLETED (the record the tick writes at the
 *   end of `main()`), and `lastRunAt` when the unit last RAN, which a tick that died moves as well as one that finished
 */
export type GateUnitReading = { failed: boolean; failedAt?: number | string; lastRecordAt: number | string; lastRunAt: number | string };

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

/** Whether a run is bad, for the runs of one workflow. */
export type RunPredicate = (run: RunAnswer) => boolean;

/** The fleet-watch state, as the down reading takes it: each worker's name to the time it went non-ready, and when the file was written. */
export type FleetDownReading = { state: Record<string, number | string>; writtenAt?: number | string; };

/** The fleet-watch state before it is checked: any value of either field. */
export type UncheckedFleetState = { state?: unknown; writtenAt?: unknown };

/** A reason the gate is down, and the time that reason began. */
export type CrashReason = { at: number; why: string; };

/** The times and the limit that decide whether ticks are silent. */
export type SilentTicksQuery = { lastRecordAt: number; lastRunAt: number; now: number; staleAfter: number; };

/** What a reader gives: its reading, or a promise of it. */
export type Reading<T> = () => T | Promise<T>;

/** One reader for each incident kind, and the two optional reads a message's words come from. */
export type IncidentReaders = {
  readTrunkRuns?: Reading<RunAnswer[]>;
  readGateUnit?: Reading<GateUnitReading>;
  readFleetState?: Reading<FleetDownReading>;
  readCiRuns?: Reading<RunAnswer[]>;
  readFleetDrift?: Reading<FleetDriftReading>;
  readFixRow?: FixRowReader;
  readEpisodeStart?: (key: string) => Promise<number | null> | number | null;
};
