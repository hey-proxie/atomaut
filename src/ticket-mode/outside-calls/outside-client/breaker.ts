// @ts-check
/** module: each service's breaker: after enough failures in a row, its calls are refused for a while */
import type { BreakerState } from "../outage-lines.types.ts";
import type { Breaker, BreakerOf, BreakerSettings, CallRefusal, Clock, FailureKind, OutsideService } from "../outside-client.types.ts";
import { RETRIED } from "./failure-kind.ts";
import { type ServiceUnavailableError, unavailable, writeNotMade } from "./service-unavailable.ts";

/** How many failed attempts in a row open a service's breaker. */
export const BREAKER_FAILURES = 10;
/** How long an open breaker refuses calls before it lets one through to see whether the service is back, in ms. */
export const BREAKER_OPEN_MS = 30_000;

export function breakersOf(limit: number, openMs: number, now: Clock): BreakerOf {
  const breakers = new Map<OutsideService, Breaker>();
  return (service) => breakers.get(service) ?? breakers.set(service, new ServiceBreaker({ service, limit, openMs, now })).get(service) as Breaker;
}

/** A breaker that opens after `limit` failed attempts in a row and refuses calls for `openMs`; the first call after that goes through, and opens it again at once if it fails too. */
class ServiceBreaker implements Breaker {
  readonly #to: Readonly<BreakerSettings>;
  #failures = 0;
  #openUntil = 0;
  #last: CallRefusal | undefined;

  refusal = (isWrite: boolean): ServiceUnavailableError | null => {
    const { service, limit, now } = this.#to;
    if (this.#failures < limit || now() >= this.#openUntil) return null;
    return (isWrite ? writeNotMade : unavailable)({ service, failures: this.#failures, until: this.#openUntil, last: this.#last });
  };
  note = (kind: FailureKind | null, refusal?: CallRefusal): BreakerState => {
    const { limit, openMs, now } = this.#to;
    this.#failures = kind !== null && RETRIED.has(kind) ? this.#failures + 1 : 0;
    this.#last = refusal;
    if (this.#failures >= limit) this.#openUntil = now() + openMs;
    return { failures: this.#failures, isOpen: this.#failures >= limit, retryMs: openMs, last: refusal };
  };

  constructor(to: Readonly<BreakerSettings>) {
    this.#to = to;
  }
}
