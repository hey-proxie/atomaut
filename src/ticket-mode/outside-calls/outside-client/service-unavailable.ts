// @ts-check
/** module: the error of a call a service's breaker refused, and the name each service is read by */
import { limitReadWords, limitWriteWords, readRefusalWords, writeRefusalWords } from "../outage-lines.ts";
import type { CallRefusal, OpenBreaker, OutsideService, PoolHold } from "../outside-client.types.ts";
import { lastSaid } from "./refusal-words.ts";

/** How a service is named where a person reads it. */
export const SERVICE_NAMES: Readonly<Record<OutsideService, string>> = { linear: "Linear", github: "GitHub", herdr: "herdr" };

const MS_PER_SECOND = 1000;

/** The error a call fails with when its service's breaker is open: the service is unavailable, and it is not asked. Transient ({@link isTransient}). */
export class ServiceUnavailableError extends Error {
  readonly service: OutsideService;
  /** When the breaker lets a call through again, in ms since the epoch. */
  readonly until: number;
  constructor({ service, failures, until, last }: OpenBreaker, options?: ErrorOptions) {
    super(`${readRefusalWords(SERVICE_NAMES[service], failures, until)}${afterWords(last)}`, options);
    this.name = "ServiceUnavailableError";
    this.service = service;
    this.until = until;
  }
}

/** What follows a refusal's words when the service answered the `last` call that failed. PURE. */
const afterWords = (last: CallRefusal | undefined): string => (last === undefined ? "" : `: ${lastSaid(last)}`);

/** {@link ServiceUnavailableError} for a read through the breaker `open` says is open. PURE. */
export const unavailable = (open: OpenBreaker): ServiceUnavailableError => new ServiceUnavailableError(open);

/** {@link ServiceUnavailableError} for a write to GitHub through the breaker `open` says is open, whose words say it was not made (HEY-503). PURE. */
export const writeNotMade = (open: OpenBreaker): ServiceUnavailableError =>
  Object.assign(new ServiceUnavailableError(open), { message: `${writeRefusalWords(SERVICE_NAMES[open.service], open.failures)}${afterWords(open.last)}` });

/** {@link ServiceUnavailableError} for a read of an allowance of `service` that `hold` holds. PURE. */
export const limitReached = (service: OutsideService, hold: PoolHold): ServiceUnavailableError =>
  Object.assign(new ServiceUnavailableError({ service, failures: 0, until: hold.until }), { message: limitReadWords(SERVICE_NAMES[service], hold) });

/** {@link ServiceUnavailableError} for a write of an allowance of `service` that `hold` holds, which says it was not made. PURE. */
export const limitWriteNotMade = (service: OutsideService, hold: PoolHold): ServiceUnavailableError =>
  Object.assign(limitReached(service, hold), { message: limitWriteWords(SERVICE_NAMES[service], hold) });

/**
 * The error an attempt that ran past its time fails with: a `network` failure.
 * @param service the service the attempt calls
 * @param ms how long the attempt was allowed, in ms
 */
export const attemptTimedOut = (service: OutsideService, ms: number): Error => new DOMException(`${SERVICE_NAMES[service]} did not answer within ${ms / MS_PER_SECOND} s`, "TimeoutError");
