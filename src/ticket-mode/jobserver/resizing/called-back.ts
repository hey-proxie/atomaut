// @ts-check
/**
 * What the elastic leases that name a least give back to those who wait (HEY-526, `docs/adr/0028-a-grown-lease-is-lent.md`). PURE.
 *
 * WHO CALLS: each round on an open pull request that waits for CPU, at once, and each ask that has waited {@link ASK_CALLS_AFTER_MS}. Rounds come first. WHO GIVES: a lease with a `least` (`--min-jobs`), down to it, and, when several wait, no
 * lower than an equal part. A caller that all they may give cannot satisfy is passed over, so no core stands idle for it.
 *
 * NOTHING IS STOPPED: this only bounds what the holder is told at its next ask, so what runs finishes first. THE RESERVE outranks the least: what short work and runs take of it still shrinks a lease as before.
 */
import { present } from "../../../lib/present.ts";
import { ticketKeyOf } from "../../host-memory/words.ts";
import type { Peaks } from "../../host-pressure/resource-use/peaks.types.ts";
import { cutTo } from "../booking/booking.ts";
import { BREAK_CHECK_LEASE } from "../booking/lease-parts.ts";
import { isWide, tokensLeft } from "../booking/ledger.ts";
import { memoryRoom, reserveOf } from "../budget.ts";
import type { Waiter } from "../desk.types.ts";
import type { Lease, Ledger, ReadLook, Wanted } from "../index.types.ts";
import type { CallContext, CalledBack, Caller, Callers, Claimed, GivingBack, GivingLease, NextShare, Spare } from "./called-back.types.ts";
import { holderWords, isElastic } from "./elastic.ts";
import type { HolderNames } from "./elastic.types.ts";

/** How long an ask waits before it calls cores back. */
export const ASK_CALLS_AFTER_MS = 60_000;

/** Nothing is called back. */
export const NONE_CALLED: CalledBack = { most: new Map(), waiting: [] };

/** Whether `lease` gives cores back: elastic, with a least, and not parked, since a parked one holds nothing. PURE. */
const isGiver = (lease: Lease): lease is GivingLease => isElastic(lease) && lease.elastic.least !== undefined && lease.parked === undefined;

/** The caller the ask of `waiter` is: its name and holder, and what it is `owed`. PURE. */
const callerOf = (waiter: Waiter, owed: Wanted): Caller => {
  const { ask, asker: { unit }, service } = waiter;
  const { jobs, memoryBytes } = owed;
  return { label: `${ask.name} (${holderLabel({ unit, ...(service !== null && { service }) })})`, jobs, memoryBytes };
};

/** How a person reads who holds `unit`, or `service`: its ticket's key, else {@link holderWords}. PURE. */
export const holderLabel = ({ unit, service }: Readonly<HolderNames>): string => ticketKeyOf({ unit: unit ?? "" }) ?? holderWords({ unit, ...(service !== undefined && { service }) });

/** What is called back from the leases of `look` by those of `from` who call: every one of its `rounds`, then each of its `waiters` that has waited long enough by `now`, sized by its `--min-jobs` with the `peaks`, else by `owedTo`. PURE. */
export function calledBy(look: ReadLook, from: Callers): CalledBack {
  const { rounds, waiters, now, owedTo, peaks } = from;
  const long = waiters.filter((waiter) => now - waiter.since >= ASK_CALLS_AFTER_MS);
  const called = calledBack(look, [...rounds.map(({ key, jobs }) => ({ label: key, jobs, memoryBytes: 0 })), ...long.map((waiter) => callerOf(waiter, leastWanted(waiter, peaks) ?? owedTo(waiter)))]);
  const served = rounds.map(({ key }) => key).filter((key) => called.waiting.includes(key));
  return served.length === 0 ? called : { ...called, rounds: served };
}

/** The `--min-jobs` that the ask of `waiter` named, with their memory by `peaks`: it starts with no fewer, so that is what it calls for. Null for one that named none, and for a wide one, whose memory does not follow its jobs. PURE. */
function leastWanted(waiter: Waiter, peaks: Peaks): Wanted | null {
  const { ask, resumes } = waiter;
  const { minJobs, jobs } = ask;
  const isUncut = ask.wide === true || resumes !== undefined;
  if (isUncut || minJobs === undefined || jobs === undefined) return null;
  return cutTo(peaks, ask, { jobs: Math.min(minJobs, jobs), basis: jobs });
}

/** What the `callers`, in their order, call back from the leases of `look`. PURE. */
export function calledBack(look: ReadLook, callers: readonly Caller[]): CalledBack {
  const givers = look.ledger.filter(isGiver);
  if (givers.length === 0) return NONE_CALLED;
  const free = tokensLeft(look.ledger, look.sample, look.runCores) - reserveOf(look.sample).tokens;
  const context: CallContext = { givers, free, spare: memoryRoom(look) };
  let claimed: Claimed = { waiting: [], jobs: 0, memoryBytes: 0, floors: new Map() };
  for (const caller of callers) claimed = claimedWith(claimed, caller, context);
  if (claimed.waiting.length === 0) return NONE_CALLED;
  return { most: mostFor(givers, claimed, free), waiting: claimed.waiting };
}

/** What `claimed` becomes with `caller` on the host of `context`, or `claimed` again when the givers cannot satisfy it too. PURE. */
function claimedWith(claimed: Claimed, caller: Caller, context: CallContext): Claimed {
  const { givers, free, spare } = context;
  const memoryBytes = claimed.memoryBytes + caller.memoryBytes;
  const short = Math.max(0, memoryBytes - spare);
  const floors = floorsOf(givers, claimed.waiting.length + 1, { free, isShort: short > 0 });
  const paying = givers.filter((each) => !isWide(each));
  const freeing = short === 0 ? 0 : Math.max(0, free) + Math.ceil(short / Math.min(...paying.map((each) => each.elastic.perJobBytes)));
  const jobs = Math.max(claimed.jobs + caller.jobs, freeing);
  const loose = givers.reduce((sum, each) => sum + each.jobs - jobsOf(floors, each), 0);
  return jobs - free <= loose ? { waiting: [...claimed.waiting, caller.label], jobs, memoryBytes, floors } : claimed;
}

/** The fewest jobs each of the `givers` keeps beside `callers` that wait, where `free` cores are free: its least, and for several callers an equal part of all the givers could hold. Never more than it holds. A wide one keeps all it holds for callers that `isShort` of memory, which its cores would not free (HEY-528). PURE. */
function floorsOf(givers: readonly GivingLease[], callers: number, { free, isShort }: Spare): ReadonlyMap<string, number> {
  const pool = free + givers.reduce((sum, each) => sum + each.jobs, 0);
  const part = callers > 1 ? Math.floor(pool / (callers + givers.length)) : 0;
  return new Map(givers.map((each) => [each.id, isShort && isWide(each) ? each.jobs : Math.min(each.jobs, Math.max(each.elastic.least, part))]));
}

/** The most each of the `givers` may hold for what is `claimed` where `free` cores are free: what is short is taken a core at a time from the largest, the youngest of equals; what is over may be grown into. PURE. */
function mostFor(givers: readonly GivingLease[], claimed: Claimed, free: number): ReadonlyMap<string, number> {
  const over = claimed.jobs - free;
  const most = new Map(givers.map((each) => [each.id, each.jobs + Math.max(0, -over)]));
  const youngestFirst = givers.toSorted((a, b) => b.at - a.at);
  for (let left = over; left > 0; left--) takeOne(most, youngestFirst, claimed.floors);
  return most;
}

/** Take one core of `most` from the largest of the `givers` above its floor among `floors`, the first of equals. */
function takeOne(most: Map<string, number>, givers: readonly GivingLease[], floors: ReadonlyMap<string, number>): void {
  const above = givers.filter((each) => jobsOf(most, each) > jobsOf(floors, each));
  const size = Math.max(...above.map((each) => jobsOf(most, each)));
  const largest = present(above.find((each) => jobsOf(most, each) === size), "the largest lease above its floor");
  most.set(largest.id, size - 1);
}

/** The jobs that `jobs`, which has a figure for every lease that gives, has for `lease`. PURE. */
const jobsOf = (jobs: ReadonlyMap<string, number>, lease: GivingLease): number => present(jobs.get(lease.id), "the figure of a lease that gives");

/** Each lease of `ledger` that holds more than the `next` its ask would be given, because of what is `called` back. PURE. */
export function givingBackOf(ledger: Ledger, called: CalledBack, next: NextShare): GivingBack[] {
  const over = ledger.filter(isGiver).filter((lease) => (called.most.get(lease.id) ?? Infinity) < lease.jobs);
  const given = over.map((lease) => ({ lease, cores: lease.jobs - next(lease) })).filter(({ cores }) => cores > 0);
  return given.map(({ lease, lease: { name, unit, service }, cores }) => ({ name, unit, ...(service !== undefined && { service }), ...(isWide(lease) && { wide: true as const }), cores, caller: called.waiting[0], more: called.waiting.length - 1 }));
}

/** The line `atomaut budget` says of the lease `given`, which gives back. PURE. */
export function givingBackWords(given: GivingBack): string {
  const { name, cores, caller, more, unit, service, wide } = given;
  const items = name === BREAK_CHECK_LEASE ? "copies" : "items";
  const waits = more === 0 ? `${caller} waits` : `${caller} and ${more} more wait`;
  const when = wide === true ? "at the next look" : `after its running ${items}`;
  return `${name} (${holderLabel({ unit, ...(service !== undefined && { service }) })}) gives back ${cores} core${cores === 1 ? "" : "s"} ${when}: ${waits}`;
}
