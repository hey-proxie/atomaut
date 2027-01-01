// @ts-check
/**
 * What a parked lease is booked again as (HEY-576, `docs/adr/0043-a-suite-starts-when-the-jobserver-leases-it-its-least-cores.md`). PURE.
 *
 * IT COMES BACK WITH THE CORES THAT ARE FREE, at least a suite's least, whatever kind of lease it has, with its memory whole: the CPU quota holds its scope to the cores booked to it (ADR 0036), so a command that runs more processes than
 * that is slower and takes nothing from anybody. A fixed one that had more than its least becomes a wide one of its own size, so the board gives it the rest as cores come free.
 *
 * SOME ARE BOOKED WHOLE: a break check's, one whose command made scopes of its own, which hold their own quotas, and an elastic one that is not wide, whose holder sizes itself by asking for its share.
 */
import { present } from "../../../lib/present.ts";
import { BREAK_CHECK_LEASE } from "../booking/lease-parts.ts";
import { isWide } from "../booking/ledger.ts";
import type { Resumption } from "../desk.types.ts";
import type { Elastic, Lease, Wanted } from "../index.types.ts";
import type { ElasticLease } from "../resizing/elastic.types.ts";
import type { ResumedFrom } from "./resumed-lease.types.ts";

/** Whether `lease` is booked again with all it had and no fewer cores. PURE. */
export const isBookedWhole = (lease: Lease): boolean => lease.name === BREAK_CHECK_LEASE || lease.coresUsed?.hasParts === true || (lease.elastic !== undefined && !isWide(lease));

/** The most cores the parked `lease` asks for again: what it gave back, as `parked` says, but for one that its `coresUsed` says was fixed, which may hold as many as its `elastic` record says it could (its other figures were cut to what it last held). PURE. */
export function resumedSize({ parked, elastic, coresUsed }: Lease): number {
  const fixedMost = coresUsed?.wasFixed === true ? elastic?.most : undefined;
  return fixedMost ?? present(parked, "what the parked lease had").jobs;
}

/** What booking the parked `lease` again asks for: all that is `wanted`, or no fewer cores of it than its `least` when it need not come back whole. PURE. */
export function resumption(lease: Lease, wanted: Wanted, least: number): Resumption {
  const whole = { id: lease.id, wanted };
  return isBookedWhole(lease) ? whole : { ...whole, least: Math.min(least, wanted.jobs) };
}

/** `booked`, a lease that had `had` cores and takes no fewer than `least`: a fixed one that had more than that becomes a wide one of its own size. Any other is itself. PURE. */
export function resumedAs(booked: Lease, { had, least }: ResumedFrom): Lease {
  if (booked.elastic !== undefined || had <= least || isBookedWhole(booked)) return booked;
  return fixedAsWide(booked, had);
}

/** The fixed `lease` as a wide one of `had` cores, its own unless it had more, marked as one that was fixed. Its memory is as it was. PURE. */
export function fixedAsWide(lease: Lease, had: number = lease.jobs): ElasticLease {
  const elastic = { ...wideOf({ jobs: had, memoryBytes: lease.memoryBytes }), most: had };
  return { ...lease, elastic, mostJobs: had, coresUsed: { ...lease.coresUsed, jobs: lease.jobs, wasFixed: true } };
}

/** The `elastic` record of a fixed lease of `jobs` and `memoryBytes` as a wide one: its workers, and what it started with, are its jobs. PURE. */
export const wideOf = ({ jobs, memoryBytes }: Pick<Lease, "jobs" | "memoryBytes">): Elastic => ({ startedJobs: jobs, perJobBytes: memoryBytes / jobs, workers: jobs });
