// @ts-check
/**
 * What keeps a wide ask from waiting for ever behind smaller ones that came later (HEY-306, `docs/adr/0029-cores-are-kept-for-the-oldest-waiter.md`). PURE.
 *
 * AN ASK THAT HAS WAITED {@link PASSED_OVER_MS} MAY START ON HALF ITS JOBS, and if even that does not fit, the cores that come free are kept for it. One ask at a time has that reservation: the one that asked first.
 *
 * A RESERVATION IS GIVEN ONLY WHEN LEASES THAT END CAN SATISFY IT. A lease whose holder is itself waiting for another may never end, since that other may be what it waits on, so a run that holds a lease while it asks again does not stop the host.
 */
import { type Asker, type Look, reserveOf } from "./budget.ts";
import { unleasedServices } from "../host-pressure/services.ts";
import { holderOf, tokensLeft } from "./ledger.ts";

/** How long an ask waits before it may start on fewer jobs, and before cores are kept for it. */
export const PASSED_OVER_MS = 180_000;

/** How long cores are kept for an ask that is short of memory: no lease's end promises memory, so it must not hold the host. */
export const MEMORY_KEPT_MS = 600_000;

/** The most leases of one job that pass a reservation at a time. */
const MOST_PASSING = 2;

/** What of an ask says how few jobs it may start with. `elastic` is that its holder asks again, so it starts on what is free. */
export type LeastOf = Readonly<{ jobs?: number; minJobs?: number; single?: boolean; elastic?: boolean }>;

/** The fewest jobs an ask that has waited `waitedMs` may start with: the `minJobs` it named, else all its `jobs` until {@link PASSED_OVER_MS} and half of them after. Null for one that names no count to cut, as a `single` or `elastic` one. PURE. */
export function leastOf({ jobs, minJobs, single, elastic }: LeastOf, waitedMs: number): number | null {
  if (jobs === undefined || single === true || elastic === true) return null;
  if (minJobs !== undefined) return Math.min(minJobs, jobs);
  return waitedMs >= PASSED_OVER_MS ? Math.ceil(jobs / 2) : jobs;
}

/** Whether an ask is for one job: one whose `jobs` is one, or one `single` process. PURE. */
export const isOneJob = ({ jobs, single }: LeastOf): boolean => single === true || jobs === 1;

/** The cores a lease of `asker` could take on `look` if every lease had ended but its own run's and those of the holders among `waiting`: at least one for a caller that holds nothing. None is worked out for a host that cannot be read. PURE. */
export function capacityOf(asker: Asker, look: Look, waiting: readonly Asker[]): number {
  const { sample, ledger, runs } = look;
  if ("unavailable" in sample) return 0;
  const staying = new Set([asker, ...waiting].map(holderOf));
  const stay = ledger.filter((lease) => staying.has(holderOf(lease)));
  const host = { cores: sample.cores, services: unleasedServices(ledger, sample.services) };
  const holdsNothing = !ledger.some((lease) => holderOf(lease) === holderOf(asker));
  return Math.max(tokensLeft(stay, host, runs) - reserveOf(sample).tokens, holdsNothing ? 1 : 0);
}

/** How many leases of one job may be held past a reservation whose ask needs `least` of the `capacity` cores: never one the ask needs. PURE. */
export const roomPast = (capacity: number, least: number): number => Math.min(MOST_PASSING, capacity - least);
