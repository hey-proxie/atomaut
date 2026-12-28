// @ts-check
/**
 * What the elastic leases that name a least give back to those who wait (HEY-526, `docs/adr/0028-a-grown-lease-is-lent.md`). PURE.
 *
 * WHO CALLS: each round on an open pull request that waits for CPU, at once, and each ask that has waited {@link ASK_CALLS_AFTER_MS}. Rounds come first. WHO GIVES: a lease with a `least` (`--min-jobs`), down to it, and, when several wait, no
 * lower than an equal part. A caller that all they may give cannot satisfy is passed over, so no core stands idle for it.
 *
 * NOTHING IS STOPPED: this only bounds what the holder is told at its next ask, so what runs finishes first. THE RESERVE outranks the least: what short work and runs take of it still shrinks a lease as before.
 */
import { cutTo } from "./booking.ts";
import { memoryRoom, reserveOf } from "./budget.ts";
import type { Peaks } from "../host-pressure/peaks.types.ts";
import type { CallContext, CalledBack, Caller, Callers, Claimed, GivingBack, NextShare } from "./called-back.types.ts";
import type { Waiter } from "./desk.types.ts";
import { holderWords, isElastic } from "./elastic.ts";
import type { ElasticLease } from "./elastic.types.ts";
import type { Lease, Ledger, ReadLook, Wanted } from "./index.types.ts";
import { BREAK_CHECK_LEASE } from "./lease-parts.ts";
import { tokensLeft } from "./ledger.ts";
import { ticketKeyOf } from "../host-memory/words.ts";

/** How long an ask waits before it calls cores back. */
export const ASK_CALLS_AFTER_MS = 60_000;

/** Nothing is called back. */
export const NONE_CALLED: CalledBack = { most: new Map(), waiting: [] };

/** Whether `lease` gives cores back: elastic, with a least, and not parked, since a parked one holds nothing. PURE. */
const isGiver = (lease: Lease): lease is ElasticLease => isElastic(lease) && lease.elastic.least !== undefined && lease.parked === undefined;

/** The caller the ask of `waiter` is: its name and holder, and what it is `owed`. PURE. */
const callerOf = (waiter: Waiter, owed: Wanted): Caller => {
  const { ask, asker: { unit }, service } = waiter;
  const { jobs, memoryBytes } = owed;
  const holder = ticketKeyOf({ unit: unit ?? "" }) ?? holderWords({ unit, ...(service === null ? {} : { service }) });
  return { label: `${ask.name} (${holder})`, jobs, memoryBytes };
};

/** What is called back from the leases of `look` by those of `from` who call: every one of its `rounds`, then each of its `waiters` that has waited long enough by `now`, sized by its `--min-jobs` with the `peaks`, else by `owedTo`. PURE. */
export function calledBy(look: ReadLook, from: Callers): CalledBack {
  const { rounds, waiters, now, owedTo, peaks } = from;
  const long = waiters.filter((waiter) => now - waiter.since >= ASK_CALLS_AFTER_MS);
  return calledBack(look, [...rounds.map(({ key, jobs }) => ({ label: key, jobs, memoryBytes: 0 })), ...long.map((waiter) => callerOf(waiter, leastWanted(waiter, peaks) ?? owedTo(waiter)))]);
}

/** The `--min-jobs` that the ask of `waiter` named, with their memory by `peaks`: it starts with no fewer, so that is what it calls for. Null for one that named none. PURE. */
function leastWanted(waiter: Waiter, peaks: Peaks): Wanted | null {
  const { ask, resumes } = waiter;
  const { minJobs, jobs } = ask;
  if (resumes !== undefined || minJobs === undefined || jobs === undefined) return null;
  return cutTo(peaks, ask, { jobs: Math.min(minJobs, jobs), basis: jobs });
}

/** What the `callers`, in their order, call back from the leases of `look`. PURE. */
export function calledBack(look: ReadLook, callers: readonly Caller[]): CalledBack {
  const givers = look.ledger.filter(isGiver);
  if (givers.length === 0) return NONE_CALLED;
  const free = tokensLeft(look.ledger, look.sample, look.runCores) - reserveOf(look.sample).tokens;
  const context: CallContext = { look, free, spare: memoryRoom(look) };
  let claimed: Claimed = { waiting: [], jobs: 0, memoryBytes: 0, floors: new Map() };
  for (const caller of callers) claimed = claimedWith(claimed, caller, context);
  if (claimed.waiting.length === 0) return NONE_CALLED;
  return { most: mostFor(givers, claimed, free), waiting: claimed.waiting };
}

/** What `claimed` becomes with `caller` on the host of `context`, or `claimed` again when the givers cannot satisfy it too. PURE. */
function claimedWith(claimed: Claimed, caller: Caller, context: CallContext): Claimed {
  const { look, free, spare } = context;
  const givers = look.ledger.filter(isGiver);
  const floors = floorsOf(givers, claimed.waiting.length + 1, free);
  const memoryBytes = claimed.memoryBytes + caller.memoryBytes;
  const short = Math.max(0, memoryBytes - spare);
  const freeing = short === 0 ? 0 : Math.max(0, free) + Math.ceil(short / Math.min(...givers.map((each) => each.elastic.perJobBytes)));
  const jobs = Math.max(claimed.jobs + caller.jobs, freeing);
  const loose = givers.map((each) => ({ jobs: each.jobs - floors.get(each.id)!, bytes: (each.jobs - floors.get(each.id)!) * each.elastic.perJobBytes }));
  const isMet = jobs - free <= loose.reduce((sum, each) => sum + each.jobs, 0) && short <= loose.reduce((sum, each) => sum + each.bytes, 0);
  return isMet ? { waiting: [...claimed.waiting, caller.label], jobs, memoryBytes, floors } : claimed;
}

/** The fewest jobs each of the `givers` keeps beside `callers` that wait, where `free` cores are free: its least, and for several callers an equal part of all the givers could hold. Never more than it holds. PURE. */
function floorsOf(givers: readonly ElasticLease[], callers: number, free: number): ReadonlyMap<string, number> {
  const pool = free + givers.reduce((sum, each) => sum + each.jobs, 0);
  const part = callers > 1 ? Math.floor(pool / (callers + givers.length)) : 0;
  return new Map(givers.map((each) => [each.id, Math.min(each.jobs, Math.max(each.elastic.least!, part))]));
}

/** The most each of the `givers` may hold for what is `claimed` where `free` cores are free: what is short is taken a core at a time from the largest, the youngest of equals; what is over may be grown into. PURE. */
function mostFor(givers: readonly ElasticLease[], claimed: Claimed, free: number): ReadonlyMap<string, number> {
  const over = claimed.jobs - free;
  const most = new Map(givers.map((each) => [each.id, each.jobs + Math.max(0, -over)]));
  const youngestFirst = givers.toSorted((a, b) => b.at - a.at);
  for (let left = over; left > 0; left--) takeOne(most, youngestFirst, claimed.floors);
  return most;
}

/** Take one core of `most` from the largest of the `givers` above its floor among `floors`, the first of equals. */
function takeOne(most: Map<string, number>, givers: readonly ElasticLease[], floors: ReadonlyMap<string, number>): void {
  const above = givers.filter((each) => most.get(each.id)! > floors.get(each.id)!);
  const size = Math.max(...above.map((each) => most.get(each.id)!));
  const largest = above.find((each) => most.get(each.id) === size)!;
  most.set(largest.id, size - 1);
}

/** Each lease of `ledger` that holds more than the `next` its ask would be given, because of what is `called` back. PURE. */
export function givingBackOf(ledger: Ledger, called: CalledBack, next: NextShare): GivingBack[] {
  const over = ledger.filter(isGiver).filter((lease) => (called.most.get(lease.id) ?? Infinity) < lease.jobs);
  const given = over.map((lease) => ({ lease, cores: lease.jobs - next(lease) })).filter(({ cores }) => cores > 0);
  return given.map(({ lease: { name, unit, service }, cores }) => ({ name, unit, ...(service === undefined ? {} : { service }), cores, caller: called.waiting[0]!, more: called.waiting.length - 1 }));
}

/** The line `atomaut budget` says of the lease `given`, which gives back. PURE. */
export function givingBackWords(given: GivingBack): string {
  const { name, cores, caller, more, unit, service } = given;
  const holder = ticketKeyOf({ unit: unit ?? "" }) ?? holderWords({ unit, ...(service === undefined ? {} : { service }) });
  const items = name === BREAK_CHECK_LEASE ? "copies" : "items";
  const waits = more === 0 ? `${caller} waits` : `${caller} and ${more} more wait`;
  return `${name} (${holder}) gives back ${cores} core${cores === 1 ? "" : "s"} after its running ${items}: ${waits}`;
}
