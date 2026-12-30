/** How old or how long each incident reading must be, and how many boxes a message names. */
import { TICK_INTERVAL_MS } from "../stall.ts";

export const MINUTE_MS = 60_000;
export const MAX_NAMED = 5;

export const DEFAULT_INCIDENT_CONFIG = Object.freeze({
  /** A tick record older than this many ticks means the gate is not running. */
  gateStaleTicks: 3,
  tickIntervalMs: TICK_INTERVAL_MS,
  /** Non-ready this long is fleet-watch's own definition of overdue (`DEFAULT_THRESHOLD_MS` there), so this is not a second opinion. */
  fleetThresholdMs: 10 * MINUTE_MS,
  /** A fleet-watch file older than this is not a reading of the fleet. */
  fleetStateMaxAgeMs: 30 * MINUTE_MS,
  /** The hourly drift check runs every hour: a record (or a mirror of it) older than two of them is not a reading of the fleet. */
  fleetDriftMaxAgeMs: 2 * 60 * MINUTE_MS,
});
