// @ts-check
/**
 * What a lease is booked at, beside what it is allowed (HEY-446, `docs/adr/0035-a-lease-is-booked-at-its-peak-and-capped-by-its-name.md`). PURE.
 *
 * ALLOWED is the larger of the memory a command named and the memory it was measured to take: its cap follows that. BOOKED is what the host holds back for it: with {@link BOOKED_FROM} measured peaks or more, the worst of all kept ones with
 * a margin, when that is less. For a lease of a fixed size a peak made with more jobs is never scaled down, since part of a command's memory does not depend on its jobs; an elastic one keeps a figure for each job.
 *
 * A HISTORY OF TOTALS ONLY is shared over the `basis`, the jobs the ask declared or the cores free to it, and not over the jobs tried: each would then be booked at the whole total.
 */
import { commandKey, expectedPeak, expectedPerJob } from "../host-pressure/peaks.ts";
import type { Peaks, Peak } from "../host-pressure/peaks.types.ts";
import { BYTES_PER_GB } from "./budget.ts";
import type { Fits, JobsOf, MeasuredPeak, PerJob, TotalFor, TotalJobs } from "./booking.types.ts";
import type { Ask, Wanted } from "./index.types.ts";

/** The least peaks, each saying how many jobs made it, for a booking to be lowered. */
export const BOOKED_FROM = 3;

const MARGIN = 1.2;

/** What a heavy command with no history is taken to need for each of its jobs. */
const BYTES_PER_JOB = BYTES_PER_GB;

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

/** `jobs` of the `ask`: what they are booked at and allowed, by `peaks`, a learnt total shared over `basis` jobs. PURE. */
export function cutTo(peaks: Peaks, ask: Ask, { jobs, basis }: JobsOf): Wanted {
  return { jobs, ...bookedAt(jobs * allowedPerJob(peaks, ask, basis), bookedBytes(peaks, ask, { jobs, basis })) };
}

/** What one job of `ask` is allowed: the larger of the memory it named for each of its jobs and what its command was measured to take for each by `peaks`, else a gigabyte. `basis` stands for the jobs it declared when it declared none. PURE. */
export function allowedPerJob(peaks: Peaks, ask: Ask, basis: number): number {
  const named = ask.memoryBytes === undefined || ask.jobs === undefined ? 0 : ask.memoryBytes / ask.jobs;
  return Math.max(named, measured(peaks, ask.name, ask.jobs ?? basis) ?? 0) || BYTES_PER_JOB;
}

/** What `jobs` of `ask` are booked at together by `peaks`, a learnt total shared over `basis` jobs: all that they are allowed, unless the `ask` named more than its command's history says it takes. One that is elastic keeps a figure for each job. PURE. */
export function bookedBytes(peaks: Peaks, ask: Ask, { jobs, basis }: JobsOf): number {
  const allowed = allowedPerJob(peaks, ask, basis);
  if (isElasticAsk(ask)) return jobs * bookedPerJob(peaks, ask, { allowed, declared: ask.jobs ?? basis });
  const worst = isBookedByPeak(ask) ? worstWithMargin(peaks, ask.name, jobs) : null;
  if (worst === null) return jobs * allowed;
  return Math.min(jobs * allowed, Math.max(jobs * (measured(peaks, ask.name, ask.jobs ?? basis) ?? 0), worst));
}

/** What one job of an elastic `ask` is booked at by `peaks`: `allowed` is what it may use, and `declared` the jobs it named or stands for. PURE. */
export function bookedPerJob(peaks: Peaks, ask: Ask, { allowed, declared }: PerJob): number {
  const worst = isBookedByPeak(ask) ? worstPerJob(peaks, ask.name) : null;
  return worst === null ? allowed : Math.min(allowed, Math.max(worst, measured(peaks, ask.name, declared) ?? 0));
}

/** What an `ask` that names a `total` of memory and no jobs is given by `peaks`, of the `declared` jobs: those the total holds. PURE. */
export function totalFor(peaks: Peaks, ask: Ask, { total, declared }: TotalFor): Wanted {
  const jobs = jobsInTotal(peaks, ask.name, { total, declared });
  if (isElasticAsk(ask)) return { jobs, ...bookedAt(total, jobs * bookedPerJob(peaks, ask, { allowed: total / jobs, declared: jobs })) };
  return { jobs, ...totalBooking(peaks, ask, { total, jobs }) };
}

/** What a `total` of memory that `ask` named for `jobs` jobs is booked at: the total, or the worst its command was measured to take with them, by `peaks`, when that is less. PURE. */
export function totalBooking(peaks: Peaks, ask: Ask, { total, jobs }: TotalJobs): Pick<Wanted, "memoryBytes" | "allowedBytes"> {
  const worst = isBookedByPeak(ask) ? worstWithMargin(peaks, ask.name, jobs) : null;
  return bookedAt(total, Math.min(total, worst ?? total));
}

/** Whether `ask` may be booked under what it is allowed: its client caps by that (`capsApart`). One that named no memory is allowed what was measured, which no booking is under. PURE. */
const isBookedByPeak = ({ capsApart }: Ask): boolean => capsApart === true;

/** What one job of the command `name` was measured to take, or null with no history: the newest of the `peaks` that say how many jobs made them, else the learnt total shared out over the `declared` jobs, which asks for the same total as before. PURE. */
function measured(peaks: Peaks, name: string, declared: number): number | null {
  const key = commandKey(name);
  return expectedPerJob(peaks, key) ?? ((expectedPeak(peaks, [key])?.memoryBytes ?? 0) / declared || null);
}

/** How many of the `declared` jobs a `total` of memory, named with no jobs, holds by the measured figure for each of the command `name` in `peaks`: all of them with no history, never under one. PURE. */
function jobsInTotal(peaks: Peaks, name: string, { total, declared }: TotalFor): number {
  const perJob = measured(peaks, name, declared);
  return perJob === null ? declared : Math.max(1, Math.min(declared, Math.floor(total / perJob)));
}

/** The worst memory the command `name` was measured to take with `jobs` jobs, by `peaks`, with the margin; null with too little history. PURE. */
export function worstWithMargin(peaks: Peaks, name: string, jobs: number): number | null {
  const kept = judged(peaks, name);
  if (kept.length === 0) return null;
  return Math.ceil(Math.max(...kept.map((peak) => peak.memoryBytes * Math.max(1, jobs / peak.jobs))) * MARGIN);
}

/** The `peaks` kept of the command `name` that say how many jobs made them: none when there are too few to lower a booking. PURE. */
function judged(peaks: Peaks, name: string): readonly MeasuredPeak[] {
  const kept = (peaks[commandKey(name)] ?? []).filter(isMeasured);
  return kept.length < BOOKED_FROM ? [] : kept;
}

/** Whether `peak` says how many jobs made it. PURE. */
const isMeasured = (peak: Peak): peak is MeasuredPeak => peak.jobs !== undefined && peak.jobs > 0;

/** The largest memory one job of the command `name` was measured to take, by `peaks`, with the margin; null with too little history. PURE. */
export function worstPerJob(peaks: Peaks, name: string): number | null {
  const kept = judged(peaks, name);
  if (kept.length === 0) return null;
  return Math.ceil(Math.max(...kept.map((peak) => peak.memoryBytes / peak.jobs)) * MARGIN);
}
