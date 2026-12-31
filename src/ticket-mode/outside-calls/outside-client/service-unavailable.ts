// @ts-check
/** module: the error of a call a service's breaker refused, and the name each service is read by */
import { readRefusalWords, writeRefusalWords } from "../outage-lines.ts";
import type { OpenBreaker, OutsideService } from "../outside-client.types.ts";

/** How a service is named where a person reads it. */
export const SERVICE_NAMES: Readonly<Record<OutsideService, string>> = { linear: "Linear", github: "GitHub", herdr: "herdr" };

const MS_PER_SECOND = 1000;

/** The error a call fails with when its service's breaker is open: the service is unavailable, and it is not asked. Transient ({@link isTransient}). */
export class ServiceUnavailableError extends Error {
  readonly service: OutsideService;
  /** When the breaker lets a call through again, in ms since the epoch. */
  readonly until: number;
  constructor({ service, failures, until }: OpenBreaker, options?: ErrorOptions) {
    super(readRefusalWords(SERVICE_NAMES[service], failures, until), options);
    this.name = "ServiceUnavailableError";
    this.service = service;
    this.until = until;
  }
}

/** {@link ServiceUnavailableError} for a read, from the `service`, the `failures` in a row and when a call is let through again (`until`). PURE. */
export const unavailable = (service: OutsideService, failures: number, until: number): ServiceUnavailableError => new ServiceUnavailableError({ service, failures, until });

/** {@link ServiceUnavailableError} for a write to GitHub, whose words say it was not made (HEY-503): the `service`, the `failures` in a row and when a call is let through again (`until`). PURE. */
export const writeNotMade = (service: OutsideService, failures: number, until: number): ServiceUnavailableError =>
  Object.assign(new ServiceUnavailableError({ service, failures, until }), { message: writeRefusalWords(SERVICE_NAMES[service], failures) });

/**
 * The error an attempt that ran past its time fails with: a `network` failure.
 * @param service the service the attempt calls
 * @param ms how long the attempt was allowed, in ms
 */
export const attemptTimedOut = (service: OutsideService, ms: number): Error => new DOMException(`${SERVICE_NAMES[service]} did not answer within ${ms / MS_PER_SECOND} s`, "TimeoutError");
