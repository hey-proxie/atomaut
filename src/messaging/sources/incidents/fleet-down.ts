/** The incident of workers that stay non-ready. */
import { instant, span } from "../stall.ts";
import type { FleetDownReading, UncheckedFleetState } from "./fleet-down.types.ts";
import type { DEFAULT_INCIDENT_CONFIG} from "./thresholds.ts";
import { MAX_NAMED } from "./thresholds.ts";

/**
 * Host or fleet down, as `fleet-watch` already decided it: workers non-ready since a time, the file it writes.
 * @param reading the fleet-watch state, as read
 * @param reading.state each worker's name to the time it went non-ready
 * @param reading.writtenAt when the file was written, when the reader knows it
 * @param now the current time in ms
 * @param config the incident config, for the threshold
 */
export function fleetDownEvents(reading: FleetDownReading, now: number, config: typeof DEFAULT_INCIDENT_CONFIG): Record<string, unknown>[] {
  const since = readFleetSince(reading, now, config);
  const overdue = Object.entries(since).filter(([, at]) => now - at >= config.fleetThresholdMs).toSorted(([, a], [, b]) => a - b);
  const base = { key: "incident:fleet-down", kind: "incident", severity: "critical", links: [] };
  if (overdue.length === 0) return [{ ...base, firstSeenAt: now, text: "Every worker is ready again.", resolved: true }];
  const names = overdue.slice(0, MAX_NAMED).map(([name]) => name).join(", ");
  const more = overdue.length > MAX_NAMED ? ` and ${overdue.length - MAX_NAMED} more` : "";
  return [{ ...base, firstSeenAt: overdue[0][1] + config.fleetThresholdMs, resolved: false,
    text: `The fleet is down: ${overdue.length} worker${overdue.length === 1 ? "" : "s"} not ready for over ${span(config.fleetThresholdMs)} (${names}${more}).` }];
}

/**
 * Worker name to the time it went non-ready, validated. The age is checked only when the reader knows when the file was written: a watcher that
 * stopped leaves a clean-looking file, which is the false all-clear this module exists to refuse.
 * @param reading the fleet-watch state, as read
 * @param now the current time in ms
 * @param config the incident config, for the maximum age of the file
 */
function readFleetSince(reading: unknown, now: number, config: typeof DEFAULT_INCIDENT_CONFIG): Record<string, number> {
  const { state, writtenAt } = (reading ?? {}) as UncheckedFleetState;
  if (state === null || typeof state !== "object" || Array.isArray(state)) throw new TypeError("the fleet-watch state must be an object of name to time");
  if (writtenAt !== undefined && now - instant(writtenAt, "writtenAt") > config.fleetStateMaxAgeMs) {
    throw new RangeError(`the fleet-watch state was written ${span(now - instant(writtenAt, "writtenAt"))} ago`);
  }
  return Object.fromEntries(Object.entries(state).map(([name, since]) => [name, instant(since, `state.${name}`)]));
}
