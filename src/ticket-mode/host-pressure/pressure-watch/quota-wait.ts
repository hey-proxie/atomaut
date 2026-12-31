// @ts-check
/**
 * The CPU waiting a quota cannot explain (HEY-624), for the pressure watch. PURE.
 *
 * THE KERNEL COUNTS A TASK ITS QUOTA STOPPED AS WAITING FOR A CPU, so one throttled scope can hold the host's `cpu some` over the watch's mark, and stopping another run's command would not end that waiting. A period in which a
 * scope was stopped explains at most that whole period of waiting: what is left of a `cpu some` once the throttled share is taken off is waiting that something else caused. The largest such lower bound is the figure.
 *
 * AN UNCLEAR CASE STOPS NOTHING: with many scopes throttled at once, taking their shares off the host's figure can hide real waiting, and a quota whose throttled share is not known yet counts as fully throttled.
 */
import type { HostSample, ScopeSample } from "../sample.types.ts";
import { cpuStall } from "../state.ts";

/**
 * {@link cpuStall} of `sample` without the waiting quotas explain: the most of the host's `cpu some` less every scope's throttled share, of each scope's less its own, and of each service's that is not held to a share
 * (the sample has no throttled share for a service). Never under 0 nor over `cpuStall`, and equal to it when nothing is throttled. PURE.
 */
export function stallBeyondQuota(sample: HostSample): number {
  const { psi, scopes, services } = sample;
  const explained = scopes.reduce((sum, scope) => sum + quotaWait(scope), 0);
  const free = services.filter(({ isHeld }) => isHeld !== true);
  const left = [psi.cpu.some.avg10 - explained, ...scopes.map((scope) => (scope.cpuSome ?? 0) - quotaWait(scope)), ...free.map(({ cpuSome = 0 }) => cpuSome)];
  return Math.min(cpuStall(sample), Math.max(0, ...left));
}

/** The percent of the time a scope's `quota` can explain of its waiting: the part of its periods it was stopped in (`throttledShare`), all of it for a quota whose share is not known yet, and none with neither. PURE. */
const quotaWait = ({ quota, throttledShare = quota === undefined ? 0 : 1 }: ScopeSample): number => 100 * throttledShare;
