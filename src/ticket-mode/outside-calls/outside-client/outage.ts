// @ts-check
/** module: each service's outage, so that one that goes on is counted as one failed call */
import type { Clock, Outage, OutageOf, OutsideService } from "../outside-client.types.ts";

/**
 * How long an outage of a service counts as one failed call in the call figure, in ms (A11-345). A call that fails while an outage that another call began is younger than this is the same outage, and is only
 * observed: a host that loses its network for a minute or two is one failed call, not one for each call the board made into it. Past this, every failed call is counted again, as before, so a service that
 * stays down reads as failing.
 */
export const OUTAGE_COUNTED_ONCE_MS = 5 * 60_000;

export function outagesOf(countedOnceMs: number, now: Clock): OutageOf {
  const outages = new Map<OutsideService, Outage>();
  return (service) => outages.get(service) ?? outages.set(service, outageFor(countedOnceMs, now)).get(service) as Outage;
}

function outageFor(countedOnceMs: number, now: Clock): Outage {
  let began: number | null = null;
  return {
    brief: () => began !== null && now() - began < countedOnceMs,
    begin: (firstFailedAt) => { began ??= firstFailedAt; },
    end: () => { began = null; },
  };
}
