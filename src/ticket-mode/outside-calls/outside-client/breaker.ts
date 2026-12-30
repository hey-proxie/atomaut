// @ts-check
/** module: each service's breaker: after enough failures in a row, its calls are refused for a while */
import type { Breaker, BreakerOf, BreakerSettings, Clock, OutsideService } from "../outside-client.types.ts";
import { RETRIED } from "./failure-kind.ts";
import { unavailable, writeNotMade } from "./service-unavailable.ts";

/** How many failed attempts in a row open a service's breaker. */
export const BREAKER_FAILURES = 10;
/** How long an open breaker refuses calls before it lets one through to see whether the service is back, in ms. */
export const BREAKER_OPEN_MS = 30_000;

export function breakersOf(limit: number, openMs: number, now: Clock): BreakerOf {
  const breakers = new Map<OutsideService, Breaker>();
  return (service) => breakers.get(service) ?? breakers.set(service, breakerFor({ service, limit, openMs, now })).get(service) as Breaker;
}

/**
 * A breaker that opens after `limit` failed attempts in a row and refuses calls for `openMs`; the first call after that goes through, and opens it again at once if it fails too.
 * @param to the service the breaker guards, and when it opens
 * @param to.service the service the breaker guards
 * @param to.limit how many failed attempts in a row open it
 * @param to.openMs how long an open breaker refuses calls, in ms
 * @param to.now the clock the breaker reads, in ms since the epoch
 */
function breakerFor({ service, limit, openMs, now }: Readonly<BreakerSettings>): Breaker {
  let failures = 0;
  let openUntil = 0;
  return {
    refusal: (isWrite) => (failures >= limit && now() < openUntil ? (isWrite ? writeNotMade : unavailable)(service, failures, openUntil) : null),
    note: (kind) => {
      failures = kind !== null && RETRIED.has(kind) ? failures + 1 : 0;
      if (failures >= limit) openUntil = now() + openMs;
      return { failures, isOpen: failures >= limit, retryMs: openMs };
    },
  };
}
