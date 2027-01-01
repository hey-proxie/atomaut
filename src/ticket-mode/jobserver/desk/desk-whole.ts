// @ts-check
/** What a command is given as a whole, whatever jobs it could have (HEY-434, HEY-467): a `single` process takes its whole peak, and a command whose total was learnt is given it on any number of free cores. PURE. */
import type { Peaks } from "../../host-pressure/resource-use/peaks.types.ts";
import { unleasedServices } from "../../host-pressure/resource-use/services.ts";
import { allowedTogether, bookedAt, bookedBytes, bytesByWorkers, cutTo, isElasticAsk, isTakingLearntTotal, learntTotal, limitedAt, mostThatFit, roomNeededFor, totalBooking, totalFor } from "../booking/booking.ts";
import { leastBytesOf } from "../booking/worker-memory.ts";
import { budgetFor, BYTES_PER_GB, heldToHost, memoryRoom, memoryWait, singleBytes } from "../budget.ts";
import type { Sizing, Waiter } from "../desk.types.ts";
import type { Ask, Budget, Look, Wanted } from "../index.types.ts";

/** What the lone job of an empty ledger is given of the `perJob` bytes it takes: the `memoryBytes` its budget has when that is less, though not under a gigabyte, so that it waits rather than start in none (HEY-249). PURE. */
export const loneBytes = (perJob: number, { memoryBytes }: Budget): number => Math.min(perJob, Math.max(memoryBytes, BYTES_PER_GB));

/** What `waiter`, which asks anew, asks for on `look` by the learnt `peaks`: the whole command, else the jobs it declared, cut to those whose booking fits the free memory (HEY-246). PURE. */
export function sizedByAsk(waiter: Waiter, look: Look, peaks: Peaks): Wanted {
  const { ask } = waiter;
  const budget = budgetFor(waiter.asker, look);
  const room = roomFor(budget, look);
  const whole = wholeCommand(ask, { peaks, budget, look, room });
  if (whole !== null) return whole;
  const free = Math.max(1, budget.jobs);
  const declared = isElasticAsk(ask) ? Math.max(ask.minJobs ?? 1, Math.min(ask.jobs ?? free, free)) : (ask.jobs ?? free);
  if (ask.jobs === undefined && ask.memoryBytes !== undefined) return totalFor(peaks, ask, { total: ask.memoryBytes, declared });
  const fits = mostThatFit(declared, (jobs) => roomNeededFor(peaks, ask, { jobs, basis: free, ledger: look.ledger }) <= room);
  return fits >= 1 ? cutTo(peaks, ask, { jobs: fits, basis: free }) : oneThatDoesNotFit(ask, { peaks, budget, look, room });
}

/** What `ask` is given as a whole on what `sizing` says; null for one sized by its jobs. PURE. */
export function wholeCommand(ask: Ask, sizing: Sizing): Wanted | null {
  if (ask.single === true) return { jobs: 1, ...singleBooking(ask, sizing) };
  const total = isTakingLearntTotal(sizing.peaks, ask) ? learntTotal(sizing.peaks, ask) : undefined;
  if (total === undefined) return null;
  return { jobs: jobsBeside(total, sizing), ...learntBooking(total, sizing) };
}

/** The free cores of `sizing` for a command that takes `total` bytes: all of them when its `room` holds that, else as large a share of them as of it, so a command never sizes a full pool in part of its memory; `budget` has the free cores, and `look` the host. PURE. */
function jobsBeside(total: number, { budget, room, look }: Sizing): number {
  const share = Math.min(1, room / heldToHost(total, look.sample));
  return Math.max(1, Math.floor(budget.jobs * share));
}

/** The memory of a `single` process of `ask`: what it names, else what its command was measured to take in all, else a small figure that fits the room of `sizing`. PURE. */
function singleBooking(ask: Ask, sizing: Sizing): Pick<Wanted, "memoryBytes" | "allowedBytes"> {
  if (ask.memoryBytes !== undefined) return totalBooking(sizing.peaks, ask, { total: ask.memoryBytes, jobs: 1 });
  const learnt = learntTotal(sizing.peaks, ask);
  return learnt === undefined ? { memoryBytes: singleBytes(sizing.room) } : learntBooking(learnt, sizing);
}

/** A learnt `total`: held to what the host of `look` could ever give, and, for the lone lease of an empty ledger, to what its `budget` has. PURE. */
function learntBooking(total: number, { budget, look }: Sizing): Pick<Wanted, "memoryBytes"> {
  const held = heldToHost(total, look.sample);
  return { memoryBytes: look.ledger.length === 0 ? loneBytes(held, budget) : held };
}

/** `ask` as the desk reads it: a `single` one is one job whatever `--jobs` it named (HEY-434), listed by the memory it names when it names one. PURE. */
export function asOneProcess(ask: Ask): Ask {
  if (ask.single !== true) return ask;
  return { ...ask, jobs: ask.memoryBytes === undefined ? 1 : undefined, minJobs: undefined };
}

/** The least `ask` could ever be given, which decides whether the host could give it at all: the `--min-jobs` it named, else its jobs, and the memory it named for each of them. An elastic ask starts on what is free, but not under its `--min-jobs`. PURE. */
export function narrowest(ask: Ask): Wanted {
  const { jobs, minJobs, memoryBytes = 0 } = ask;
  if (jobs === undefined) return { jobs: 0, memoryBytes };
  return { jobs: isElasticAsk(ask) ? (minJobs ?? 0) : (minJobs ?? jobs), memoryBytes: (memoryBytes / jobs) * (minJobs ?? 1) };
}

/** The one job of `ask` that the room does not hold, by what `sizing` says: on an empty ledger it is given no more than the budget has, so that it waits rather than start in none. A test run's booking is its limit, and one that names its least is not to start under it, so neither is cut to what is free and it waits: it is held only to what the host could ever give. PURE. */
export function oneThatDoesNotFit(ask: Ask, sizing: Sizing): Wanted {
  const { peaks, budget, look } = sizing;
  const basis = Math.max(1, budget.jobs);
  const isNeverCut = bytesByWorkers(peaks, ask, 1) !== null || leastBytesOf(ask) > 0;
  const cap = (bytes: number): number => {
    if (isNeverCut) return heldToHost(bytes, look.sample);
    return look.ledger.length === 0 ? loneBytes(bytes, budget) : bytes;
  };
  return { jobs: 1, ...bookedAt(cap(allowedTogether(peaks, ask, { jobs: 1, basis })), cap(bookedBytes(peaks, ask, { jobs: 1, basis }))), ...limitedAt(peaks, ask) };
}

/** Why `waiter` is short of memory on `look` for the `--min-jobs` it named, which bounds the cut made by memory, by `peaks`, or null. One job of an elastic ask is given as one of any other is, so a `--min-jobs` of 1 bounds nothing there. PURE. */
export function underLeast(waiter: Waiter, look: Look, peaks: Peaks): string | null {
  const { ask: { minJobs, jobs }, ask } = waiter;
  const isUnbounded = minJobs === undefined || jobs === undefined || (minJobs === 1 && isElasticAsk(ask));
  if (isUnbounded || "unavailable" in look.sample) return null;
  const room = roomFor(budgetFor(waiter.asker, look), look);
  const needed = roomNeededFor(peaks, ask, { jobs: Math.min(minJobs, jobs), basis: jobs, ledger: look.ledger });
  return needed <= room ? null : memoryWait(needed, room, unleasedServices(look.ledger, look.sample.services));
}

/** The memory that jobs may take together on `look`; for a host that cannot be read, what the `budget` estimates. PURE. */
export function roomFor(budget: Budget, look: Look): number {
  const { sample } = look;
  return "unavailable" in sample ? budget.memoryBytes : Math.min(budget.memoryBytes, memoryRoom({ ...look, sample }));
}
