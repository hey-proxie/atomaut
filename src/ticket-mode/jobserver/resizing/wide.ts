// @ts-check
/**
 * The arithmetic of a wide lease (HEY-528, `docs/adr/0040-a-test-run-starts-with-more-workers-than-cores.md`). PURE.
 *
 * A WIDE LEASE is that of a command that may start with more workers than it has cores: its `elastic` record names its `workers`. Its scope's CPU quota holds it to its cores, the board resizes it at each look, and
 * its memory, booked for all the workers from the start, never follows them.
 */
import type { Peaks } from "../../host-pressure/resource-use/peaks.types.ts";
import { allowedPerJob, bytesByWorkers, cutTo, isTakingLearntTotal, totalFor } from "../booking/booking.ts";
import { heldToGrowBack, isWide, neededBytes } from "../booking/ledger.ts";
import { ADDED_WORKER_BYTES } from "../booking/worker-memory.ts";
import { budgetFor, memoryRoom } from "../budget.ts";
import { WIDE_LEAST_WORKERS } from "../budget-arguments.ts";
import type { Waiter } from "../desk.types.ts";
import { sizedByAsk } from "../desk/desk-whole.ts";
import type { Ask, Elastic, Lease, Ledger, Look, ReadLook, Wanted } from "../index.types.ts";
import { isOfUnnamedCores } from "./called-back.ts";
import { owedJobs, resizedTo } from "./elastic.ts";
import type { ElasticLease } from "./elastic.types.ts";
import type { Cut, InTotal, NextJobs, Sizable, WideWanted } from "./wide.types.ts";

/** How long the quota a wide run starts with, of a core a worker, is left alone, so that its runner sizes its pool from it. */
export const WIDE_START_MS = 10_000;

/**
 * What the wide ask of `waiter` is sized at on `look` by the `peaks`: its `workers` and the memory of them all. The workers are its `--jobs`, else the larger of the cores free now and half the host's, both cut to what
 * the free memory holds. Its jobs are its `--jobs` as any ask's are, and without one the cores it would have had were it not wide. A total of memory, named or learnt, is booked whole, as it is for any other ask.
 * It has {@link WIDE_LEAST_WORKERS} workers, or fewer where it would start fewer with all the memory it wants, wherever the free memory holds those added to what one job is booked; one sized by its workers (HEY-560) is given those by that rule, and none is added to it. PURE.
 */
export function wideSized(waiter: Waiter, look: Look, peaks: Peaks): Wanted {
  const room = "unavailable" in look.sample ? Infinity : memoryRoom({ ...look, sample: look.sample });
  const uncut = waiter.ask.jobs ?? Math.ceil(look.sample.cores / 2);
  const sized = sizedByMemory(waiter, look, peaks);
  if (bytesByWorkers(peaks, waiter.ask, sized.workers) !== null) return sized;
  return withLeastWorkers(sized, { ask: waiter.ask, room, least: Math.min(uncut, WIDE_LEAST_WORKERS) });
}

/** `wanted`, the size of a wide ask, with the `least` workers it is to have where the `room` holds those `added`. An ask that `named` its memory, which is the whole command's, is left as it is. PURE. */
function withLeastWorkers(wanted: WideWanted, { ask: { memoryBytes: named }, room, least }: Sizable): Wanted {
  if (named !== undefined) return wanted;
  const held = Math.floor((room - wanted.memoryBytes) / ADDED_WORKER_BYTES);
  const added = Math.min(least - wanted.workers, held);
  if (added <= 0) return wanted;
  const extra = added * ADDED_WORKER_BYTES;
  const { allowedBytes = wanted.memoryBytes } = wanted;
  return { ...wanted, added, workers: wanted.workers + added, memoryBytes: wanted.memoryBytes + extra, allowedBytes: allowedBytes + extra };
}

/** What the wide ask of `waiter` is sized at on `look` by the `peaks` and the free memory alone. PURE. */
function sizedByMemory(waiter: Waiter, look: Look, peaks: Peaks): WideWanted {
  const { ask } = waiter;
  const plain = sizedByAsk(waiter, look, peaks);
  if (ask.jobs !== undefined) return withWorkers(plain);
  const workers = Math.max(budgetFor(waiter.asker, look).jobs, Math.ceil(look.sample.cores / 2));
  if (ask.memoryBytes !== undefined || isTakingLearntTotal(peaks, ask)) return inTotal(peaks, ask, { plain, workers });
  const wide = withWorkers(sizedByAsk({ ...waiter, ask: { ...ask, jobs: workers } }, look, peaks));
  return { ...wide, jobs: Math.min(wide.jobs, plain.jobs) };
}

/** `plain`, what `ask` is sized at whose memory is a total, with as many of the `workers` as a total it named holds by the `peaks`, and no fewer than its jobs. PURE. */
function inTotal(peaks: Peaks, ask: Ask, { plain, workers }: InTotal): WideWanted {
  const held = ask.memoryBytes === undefined ? workers : totalFor(peaks, ask, { total: ask.memoryBytes, declared: workers }).jobs;
  return { ...plain, workers: Math.max(plain.jobs, held) };
}

/** `wanted`, which is sized at its jobs, with that many workers. PURE. */
const withWorkers = (wanted: Wanted): WideWanted => ({ ...wanted, workers: wanted.jobs });

/** What the lease of `ask`, given what is `wanted`, keeps: what it started with, what each of its workers takes, and the `--min-jobs` it named, by the `peaks`. PURE. */
export function wideElastic(peaks: Peaks, ask: Ask, wanted: WideWanted): Elastic {
  const { jobs, workers, added, memoryBytes, allowedBytes = memoryBytes } = wanted;
  const perJobBytes = memoryBytes / workers;
  const isWorkedOut = added === undefined && allowedBytes === memoryBytes && bytesByWorkers(peaks, ask, workers) === null;
  const allowed = isWorkedOut ? allowedPerJob(peaks, ask, workers) : allowedBytes / workers;
  const least = ask.minJobs === undefined ? {} : { least: ask.minJobs };
  return { startedJobs: jobs, perJobBytes, ...(allowed > perJobBytes && { allowedPerJobBytes: allowed }), most: workers, ...least, workers, ...(added !== undefined && { added }) };
}

/** What `ask` is given of the `sized` it asks for, cut to fewer `jobs` cores by the `peaks`: a wide ask keeps the memory of all its workers. PURE. */
export const cutAsk = (peaks: Peaks, ask: Ask, { sized, jobs }: Cut): Wanted => (ask.wide === true ? { ...sized, jobs } : cutTo(peaks, ask, { jobs, basis: sized.jobs }));

/** The leases of `ledger` that the board may resize: the wide ones, and the fixed ones of unnamed cores, which become wide when called on (HEY-655); none parked, the oldest first. PURE. */
export const resizable = (ledger: Ledger): Lease[] => ledger.filter((lease) => (isWide(lease) || (lease.elastic === undefined && isOfUnnamedCores(lease))) && lease.parked === undefined).toSorted((a, b) => a.at - b.at);

/**
 * The wide `lease` as it is after a look, by the `next` jobs: what it may have under way (`share`) and the most it may hold for those who wait (`called`). It is never under what it started with, whatever the
 * host's state, but for a call-back, and is not raised by that floor once it has gone under it, or past the most it can use (HEY-541). PURE.
 */
export function wideResized(lease: ElasticLease, { share, called }: NextJobs): Lease {
  const { startedJobs, most = Infinity } = lease.elastic;
  return resizedTo(lease, Math.max(share, Math.min(lease.jobs, startedJobs, called, most)));
}

/** The jobs owed to the `claims` of the asks that wait, on `look`, by `lease` or by all leases: a wide one owes nothing to an ask short of memory, which its cores would not free. PURE. */
export function owedBy(lease: Lease | undefined, claims: readonly Wanted[], look: ReadLook): number {
  const owed = lease !== undefined && isWide(lease) ? claims.filter((wanted) => isMemoryFree(wanted, look)) : claims;
  return owedJobs(owed, look);
}

/** Whether the memory that the ask `wanted` takes is free on `look`. PURE. */
const isMemoryFree = (wanted: Wanted, look: Look): boolean => "unavailable" in look.sample || neededBytes(wanted, heldToGrowBack(look.ledger)) <= memoryRoom({ ...look, sample: look.sample });

/** Whether any of the `claims` is short of memory on `look`. PURE. */
export const isAnyShort = (claims: readonly Wanted[], look: Look): boolean => claims.some((wanted) => !isMemoryFree(wanted, look));
