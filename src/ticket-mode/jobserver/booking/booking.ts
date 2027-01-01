// @ts-check
/**
 * What a lease is booked at, beside what it is allowed (HEY-446, `docs/adr/0035-a-lease-is-booked-at-its-peak-and-capped-by-its-name.md`). PURE.
 *
 * ALLOWED is the memory a command named, else what it was measured to take (HEY-467): its cap follows that. BOOKED is what the host holds back for it: with {@link BOOKED_FROM} measured peaks or more, the worst of all kept ones with
 * a margin, when that is less. For a lease of a fixed size a peak made with more jobs is never scaled down, since part of a command's memory does not depend on its jobs, and no figure for a job is multiplied past the
 * worst peak seen when as many jobs or more were measured (HEY-552); an elastic one keeps a figure for each job.
 *
 * A COMMAND NOTHING IS KNOWN OF, that names no memory, is booked at half a gigabyte a job and at least a gigabyte, and still allowed a gigabyte a job (HEY-525). Its jobs are what fit at a gigabyte each.
 *
 * A COMMAND'S HISTORY is that of what it is ({@link historyKey}), whatever its run named it, and that of its name while it has none.
 *
 * A TEST RUN with a history that says its jobs is allowed a base and so much a worker ({@link bytesByWorkers}, HEY-560), and booked the typical such figure when it has a scope that holds it to the limit (HEY-658); the rules above are not applied to it.
 *
 * A HISTORY OF TOTALS ONLY is shared over the `basis`, the jobs the ask declared or the cores free to it, and not over the jobs tried: each would then be booked at the whole total.
 */
import { present } from "../../../lib/present.ts";
import { commandKey, expectedPeak, expectedPerJob, learntKey } from "../../host-pressure/resource-use/peaks.ts";
import type { Peak, Peaks } from "../../host-pressure/resource-use/peaks.types.ts";
import type { Sample } from "../../host-pressure/sample.types.ts";
import { BYTES_PER_GB, heldToHost } from "../budget.ts";
import type { Ask, Elastic, Lease, NextAllowed, Wanted } from "../index.types.ts";
import type { AskedAgain, ByWorkers, Fits, JobsOf, MeasuredPeak, NeededSizing, PerJob, TotalFor, TotalJobs } from "./booking.types.ts";
import { heldToGrowBack, loanReturned, roomNeeded } from "./ledger.ts";
import { BOOKED_FROM, isSizedByWorkers, leastBytesOf, typicalWorkerBytes, workerBytes } from "./worker-memory.ts";

/** What a measured peak is booked with over it. */
export const MARGIN = 1.2;

/** What a heavy command with no history is taken to need for each of its jobs. */
const BYTES_PER_JOB = BYTES_PER_GB;

/** What each job of such a command is booked at, and the least all of them are. */
const UNKNOWN_BOOKED_PER_JOB = BYTES_PER_GB / 2;
const UNKNOWN_BOOKED_LEAST = BYTES_PER_GB;

/** Whether an ask is for a lease whose holder asks again: one that says `elastic`, and is not `detached` or `single`, which have no process that could. PURE. */
export const isElasticAsk = ({ elastic, detached, single }: Ask): boolean => elastic === true && detached !== true && single !== true;

/** What is `booked` for a command `allowed` that much: what it is allowed is said only when it is more. PURE. */
export const bookedAt = (allowed: number, booked: number): Pick<Wanted, "memoryBytes" | "allowedBytes"> => {
  const memoryBytes = Math.round(booked);
  return memoryBytes < Math.round(allowed) ? { memoryBytes, allowedBytes: Math.round(allowed) } : { memoryBytes };
};

/** The largest count up to `most` that `isFitting`, which holds for every count under one it holds for; 0 when not even 1 does. PURE. */
export function mostThatFit(most: number, isFitting: Fits): number {
  let low = 0;
  let high = most;
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    if (isFitting(middle)) low = middle;
    else high = middle - 1;
  }
  return low;
}

/** The keys what a lease's command takes is learnt under: its `name`, and what it is (`command`) when its client said. PURE. */
export const keysOfLease = ({ name, command }: Pick<Lease, "name" | "command">): string[] => [commandKey(name), ...(command === undefined ? [] : [learntKey(command)])];

/** What the command of `ask` was measured to take in all, by `peaks`, or undefined with no history. PURE. */
export const learntTotal = (peaks: Peaks, ask: Ask): number | undefined => expectedPeak(peaks, [historyKey(peaks, ask)])?.memoryBytes;

/** The key of the history of a command in `peaks`: that of what it is (`command`), else that of its `name`. PURE. */
export function historyKey(peaks: Peaks, { name, command }: Pick<Ask, "name" | "command">): string {
  return command === undefined || peaks[learntKey(command)] === undefined ? commandKey(name) : learntKey(command);
}

/** Whether `ask` is given its command's learnt total whatever cores are free: it names no memory and no jobs, is not elastic nor sized by its workers, names no least as a test run, and `peaks` have a history of its command, or of its name while it has none. PURE. */
export const isTakingLearntTotal = (peaks: Peaks, ask: Ask): boolean => ask.memoryBytes === undefined && ask.jobs === undefined && !isElasticAsk(ask) && bytesByWorkers(peaks, ask, 1) === null && leastBytesOf(ask) === 0 && learntTotal(peaks, ask) !== undefined;

/** What `workers` workers of the test run `ask` are allowed together by `peaks`; null for an ask that is not sized by its workers, or with no peak that says its jobs. PURE. */
export const bytesByWorkers = (peaks: Peaks, ask: Ask, workers: number): number | null => sizedFromWorkers(peaks, ask, { workers, size: workerBytes });

/** What `workers` of the test run `ask` are booked by `peaks`: the typical figure for one that may be booked under its limit and grows back into the difference, which a `detached` one cannot; else all they are allowed. PURE. */
const bookedByWorkers = (peaks: Peaks, ask: Ask, workers: number): number | null => sizedFromWorkers(peaks, ask, { workers, size: isBookedByPeak(ask) && ask.detached !== true ? typicalWorkerBytes : workerBytes });

/** What `size` makes of the `peaks` of the test run `ask` for `workers`; null as {@link bytesByWorkers} says. PURE. */
function sizedFromWorkers(peaks: Peaks, ask: Ask, { workers, size }: ByWorkers): number | null {
  if (!isSizedByWorkers(ask)) return null;
  const kept = (peaks[historyKey(peaks, ask)] ?? []).filter(isMeasured);
  return kept.length === 0 ? null : size(kept, { workers, margin: MARGIN, leastBytes: ask.leastBytes });
}

/** The memory that must be free for the jobs of `ask` that `sizing` names, beside its `ledger`: what `peaks` book them, and what they would add to the memory held to grow back ({@link roomNeeded}). PURE. */
export function roomNeededFor(peaks: Peaks, ask: Ask, { ledger, ...sizing }: NeededSizing): number {
  const memoryBytes = bookedBytes(peaks, ask, sizing);
  const allowedBytes = bytesByWorkers(peaks, ask, sizing.jobs) ?? memoryBytes;
  return roomNeeded({ jobs: sizing.jobs, memoryBytes, allowedBytes, isLimitBooked: true }, heldToGrowBack(ledger));
}

/** What marks what is given to `ask` when `peaks` size it by its workers, as a test run: the limit of its scope is what it is allowed, with no headroom. PURE. */
export const limitedAt = (peaks: Peaks, ask: Ask): Pick<Wanted, "isLimitBooked"> => (bytesByWorkers(peaks, ask, 1) === null ? {} : { isLimitBooked: true });

/** What `jobs` of `ask` are allowed together by `peaks`, a learnt total shared over `basis` jobs: a test run's workers what their history says they may use, and with no history of them never under the least it names (HEY-618). PURE. */
export const allowedTogether = (peaks: Peaks, ask: Ask, { jobs, basis }: JobsOf): number => bytesByWorkers(peaks, ask, jobs) ?? Math.max(leastBytesOf(ask), jobs * allowedPerJob(peaks, ask, basis));

/** What the next run of the command `lease` holds will be allowed when it names no memory, by `peaks`, on the host of `sample`: a wide one is asked for again as its workers (HEY-528), and one that was fixed until it gave cores back as the fixed one it was (HEY-541). PURE. */
export function nextAllowed(peaks: Peaks, lease: Lease, sample: Sample): NextAllowed {
  const { again, jobs } = askedAgain(lease);
  const isTotal = lease.single === true || isTakingLearntTotal(peaks, again);
  const wanted = isTotal ? present(learntTotal(peaks, again), "the peak learnt as the command was stopped") : allowedTogether(peaks, again, { jobs, basis: jobs });
  const nextBytes = heldToHost(wanted, sample);
  return { nextBytes: Math.round(nextBytes), isMost: nextBytes < wanted, ...limitedAt(peaks, again) };
}

/** The ask that the command of `lease` makes again when it names no memory, and the jobs it is for. PURE. */
function askedAgain(lease: Lease): AskedAgain {
  const { pid, name, command, single, asked } = lease;
  const { elastic, jobs: started } = beforeGivingBack(loanReturned(lease));
  const declared = elastic?.workers === undefined ? asked : elastic.workers - (elastic.added ?? 0);
  const isAskedElastic = elastic !== undefined && elastic.workers === undefined;
  const isWide = elastic?.workers !== undefined;
  const again: Ask = { pid, name, ...(command !== undefined && { command }), ...(single === true && { single }), ...(declared !== undefined && { jobs: declared }), ...(isAskedElastic && { elastic: true }), ...(isWide && { wide: true }) };
  return { again, jobs: declared ?? started };
}

/** What a lease of `jobs`, with its `elastic` record and its `coresUsed`, is sized from: one that was fixed until it gave cores back is the fixed one of the jobs it started with (HEY-541). PURE. */
const beforeGivingBack = ({ jobs, elastic, coresUsed }: Lease): Pick<Lease, "jobs" | "elastic"> => (coresUsed?.wasFixed === true ? { jobs: present(elastic, "the elastic record of a lease that gave cores back").startedJobs } : { jobs, ...(elastic !== undefined && { elastic }) });

/** `jobs` of the `ask`: what they are booked at and allowed, by `peaks`, a learnt total shared over `basis` jobs. PURE. */
export function cutTo(peaks: Peaks, ask: Ask, { jobs, basis }: JobsOf): Wanted {
  const booked = isUnknownFixed(peaks, ask) ? Math.max(UNKNOWN_BOOKED_LEAST, leastBytesOf(ask), jobs * UNKNOWN_BOOKED_PER_JOB) : bookedBytes(peaks, ask, { jobs, basis });
  return { jobs, ...bookedAt(allowedTogether(peaks, ask, { jobs, basis }), booked), ...limitedAt(peaks, ask) };
}

/** Whether `ask` is for a lease of a fixed size of which nothing is known: it names no memory, `peaks` have no history of it, its client caps by what it is allowed (`capsApart`), and it has a scope of its own, without which the booking could never follow what it uses. PURE. */
const isUnknownFixed = (peaks: Peaks, ask: Ask): boolean => ask.memoryBytes === undefined && ask.scope !== undefined && !isElasticAsk(ask) && isBookedByPeak(ask) && measured(peaks, ask, 1) === null;

/** What one job of `ask` is allowed: the memory it named for each of its jobs, else what its command was measured to take for each by `peaks`, else a gigabyte. `basis` stands for the jobs it declared when it declared none. PURE. */
export function allowedPerJob(peaks: Peaks, ask: Ask, basis: number): number {
  const named = ask.memoryBytes === undefined || ask.jobs === undefined ? 0 : ask.memoryBytes / ask.jobs;
  return named || (measured(peaks, ask, ask.jobs ?? basis) ?? BYTES_PER_JOB);
}

/** What `jobs` of `ask` are booked at together by `peaks`, a learnt total shared over `basis` jobs: all that they are allowed, unless the `ask` named more than its command's history says it takes. One that is elastic keeps a figure for each job. PURE. */
export function bookedBytes(peaks: Peaks, ask: Ask, { jobs, basis }: JobsOf): number {
  return bookedByWorkers(peaks, ask, jobs) ?? Math.max(leastBytesOf(ask), bookedByJobs(peaks, ask, { jobs, basis }));
}

/** {@link bookedBytes} of `jobs` of an `ask` that no history of its workers sizes, by `peaks`, a learnt total shared over `basis` jobs. PURE. */
function bookedByJobs(peaks: Peaks, ask: Ask, { jobs, basis }: JobsOf): number {
  const allowed = allowedPerJob(peaks, ask, basis);
  if (isElasticAsk(ask)) return jobs * bookedPerJob(peaks, ask, { allowed, declared: ask.jobs ?? basis });
  const seen = isBookedByPeak(ask) ? worstSeenWithAsMany(peaks, ask, jobs) : null;
  if (seen !== null) return Math.min(jobs * allowed, seen);
  const worst = isBookedByPeak(ask) ? worstWithMargin(peaks, ask, jobs) : null;
  if (worst === null) return jobs * allowed;
  return Math.min(jobs * allowed, Math.max(jobs * (measured(peaks, ask, ask.jobs ?? basis) ?? 0), worst));
}

/** What one job of an elastic `ask` is booked at by `peaks`: `allowed` is what it may use, and `declared` the jobs it named or stands for. PURE. */
export function bookedPerJob(peaks: Peaks, ask: Ask, { allowed, declared }: PerJob): number {
  const worst = isBookedByPeak(ask) ? worstPerJob(peaks, ask) : null;
  return worst === null ? allowed : Math.min(allowed, Math.max(worst, measured(peaks, ask, declared) ?? 0));
}

/** What an `ask` that names a `total` of memory and no jobs is given by `peaks`, of the `declared` jobs: those the total holds. PURE. */
export function totalFor(peaks: Peaks, ask: Ask, { total, declared }: TotalFor): Wanted {
  const jobs = jobsInTotal(peaks, ask, { total, declared });
  if (isElasticAsk(ask)) return { jobs, ...bookedAt(total, jobs * bookedPerJob(peaks, ask, { allowed: total / jobs, declared: jobs })) };
  return { jobs, ...totalBooking(peaks, ask, { total, jobs }) };
}

/** What a `total` of memory that `ask` named for `jobs` jobs is booked at: the total, or the worst its command was measured to take with them, by `peaks`, when that is less. PURE. */
export function totalBooking(peaks: Peaks, ask: Ask, { total, jobs }: TotalJobs): Pick<Wanted, "memoryBytes" | "allowedBytes"> {
  const worst = isBookedByPeak(ask) ? worstWithMargin(peaks, ask, jobs) : null;
  return bookedAt(total, Math.min(total, worst ?? total));
}

/** Whether `ask` may be booked under what it is allowed: its client caps by that (`capsApart`), and it has a `scope` of its own, which holds it to it. One with none, as in a reviewer's sandbox, may take all it is allowed (HEY-610). One that named no memory is allowed what was measured, which no booking is under. PURE. */
const isBookedByPeak = ({ capsApart, scope }: Ask): boolean => capsApart === true && scope !== undefined;

/** What one job of the command of `ask` was measured to take, or null with no history: the newest of the `peaks` that say how many jobs made them, else the learnt total shared out over the `declared` jobs, which asks for the same total as before. PURE. */
function measured(peaks: Peaks, ask: Ask, declared: number): number | null {
  const key = historyKey(peaks, ask);
  return expectedPerJob(peaks, key) ?? ((expectedPeak(peaks, [key])?.memoryBytes ?? 0) / declared || null);
}

/** How many of the `declared` jobs a `total` of memory, named with no jobs, holds by the measured figure for each of `ask`'s command in `peaks`: all of them with no history, never under one. PURE. */
function jobsInTotal(peaks: Peaks, ask: Ask, { total, declared }: TotalFor): number {
  const perJob = measured(peaks, ask, declared);
  return perJob === null ? declared : Math.max(1, Math.min(declared, Math.floor(total / perJob)));
}

/** The worst memory the command of `ask` was measured to take with `jobs` jobs, by `peaks`, with the margin; null with too little history. PURE. */
function worstWithMargin(peaks: Peaks, ask: Ask, jobs: number): number | null {
  const kept = judged(peaks, ask);
  if (kept.length === 0) return null;
  return Math.ceil(Math.max(...kept.map((peak) => peak.memoryBytes * Math.max(1, jobs / peak.jobs))) * MARGIN);
}

/** The worst memory the command of `ask` was measured to take at all, with the margin, when one of its `peaks` was made with `jobs` jobs or more, which fewer then take no more than; else null, and with too little history. A figure for each job of a run of few jobs is mostly what does not grow with them, so multiplying it books memory no run took (HEY-552). PURE. */
function worstSeenWithAsMany(peaks: Peaks, ask: Ask, jobs: number): number | null {
  const kept = judged(peaks, ask);
  if (kept.every((peak) => peak.jobs < jobs)) return null;
  return Math.ceil(Math.max(...kept.map((peak) => peak.memoryBytes)) * MARGIN);
}

/** The `peaks` kept of `ask`'s command that say how many jobs made them: none when there are too few to lower a booking. PURE. */
function judged(peaks: Peaks, ask: Ask): readonly MeasuredPeak[] {
  const kept = (peaks[historyKey(peaks, ask)] ?? []).filter(isMeasured);
  return kept.length < BOOKED_FROM ? [] : kept;
}

/** Whether `peak` says how many jobs made it. PURE. */
const isMeasured = (peak: Peak): peak is MeasuredPeak => peak.jobs !== undefined && peak.jobs > 0;

/** The largest memory one job of `ask`'s command was measured to take, by `peaks`, with the margin; null with too little history. PURE. */
function worstPerJob(peaks: Peaks, ask: Ask): number | null {
  const kept = judged(peaks, ask);
  if (kept.length === 0) return null;
  return Math.ceil(Math.max(...kept.map((peak) => peak.memoryBytes / peak.jobs)) * MARGIN);
}

/** What an elastic lease for `ask`, given `jobs`, `memoryBytes` and `allowedBytes`, keeps, by the `peaks`: each of its jobs takes what the grant used for one, or its share of a total named with no jobs. PURE. */
export function elasticOf(peaks: Peaks, ask: Ask, { jobs, memoryBytes, allowedBytes = memoryBytes }: Wanted): Elastic {
  const isTotal = ask.jobs === undefined && ask.memoryBytes !== undefined;
  const allowed = isTotal ? allowedBytes / jobs : allowedPerJob(peaks, ask, jobs);
  const perJobBytes = bookedPerJob(peaks, ask, { allowed, declared: ask.jobs ?? jobs });
  return { startedJobs: jobs, perJobBytes, ...(perJobBytes < allowed && { allowedPerJobBytes: allowed }), ...(ask.jobs !== undefined && { most: ask.jobs }), ...(ask.minJobs !== undefined && { least: ask.minJobs }) };
}
