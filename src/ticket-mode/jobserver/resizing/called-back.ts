// @ts-check
/**
 * What leases give back to those who wait (HEY-526, `docs/adr/0028-a-grown-lease-is-lent.md`; HEY-655, `docs/adr/0051-a-caller-that-named-no-jobs-gives-back-to-a-fair-share.md`). PURE.
 *
 * WHO CALLS: each round on an open pull request that waits for CPU, at once, and each ask that has waited {@link ASK_CALLS_AFTER_MS}. Rounds come first. A caller that all it may be given from cannot satisfy is passed over, so no core stands idle for it.
 *
 * WHO GIVES: a lease with a `least` (`--min-jobs`), down to it, and, when several wait, no lower than an equal part. And a lease whose caller named no cores ({@link isOfUnnamedCores}), down to an equal part of the givers and callers, even for one caller;
 * it gives nothing to a round, nor to an ask that is short of memory. An ask of a ticket the board queued itself takes only from the latter and from other such tickets' leases.
 *
 * NOTHING IS STOPPED: this bounds what an elastic holder is told at its next ask, so what runs finishes first, and the cores the board holds any other lease to. THE RESERVE outranks the least: what short work and runs take of it still shrinks a lease as before.
 */
import { present } from "../../../lib/present.ts";
import { ticketKeyOf } from "../../host-memory/words.ts";
import type { Peaks } from "../../host-pressure/resource-use/peaks.types.ts";
import { TICKET_UNIT } from "../../ticket-process/record.ts";
import { cutTo } from "../booking/booking.ts";
import { BREAK_CHECK_LEASE } from "../booking/lease-parts.ts";
import { growBackOf, heldToGrowBack, isWide, tokensLeft } from "../booking/ledger.ts";
import { memoryRoom, reserveOf } from "../budget.ts";
import type { Waiter } from "../desk.types.ts";
import type { Lease, Ledger, ReadLook, Wanted } from "../index.types.ts";
import { fixedAsWide } from "../waiting/resumed-lease.ts";
import type { Beside, CallContext, CalledBack, Caller, Callers, Claimed, Counted, Floors, GivingBack, NextShare, Taking } from "./called-back.types.ts";
import { askersOf, holderWords, isElastic } from "./elastic.ts";
import type { ElasticLease, HolderNames, IsFilled } from "./elastic.types.ts";

/** How long an ask waits before it calls cores back. */
export const ASK_CALLS_AFTER_MS = 60_000;

const NONE_FILLED: IsFilled = () => false;

/** Nothing is called back. */
export const NONE_CALLED: CalledBack = { most: new Map(), waiting: [] };

/**
 * Whether the caller of `lease` named no cores, so the board may make it smaller: none `asked` by `--jobs` and no least of `--min-jobs` in its `elastic` record. A `single` process and a `suite`'s lease, which gives back down to its least, are not among them.
 * Nor is one whose holder keeps what it was told: a `detached` one of `budget acquire`, a break check's by its `name`, and one whose command made scopes of its own, as `coresUsed` says, which hold their own quotas. PURE.
 */
export const isOfUnnamedCores = (lease: Lease): boolean => !isNamed(lease) && !isHeldWhole(lease);

/** Whether the caller of `lease` said how many cores: by `asked` or a least in `elastic`, or it is one `single` process or a `suite`'s. PURE. */
const isNamed = ({ asked, elastic, single, suite }: Lease): boolean => asked !== undefined || elastic?.least !== undefined || single === true || suite !== undefined;

/** Whether the holder of `lease` keeps what it was told: it is `detached`, its `name` is a break check's, or `coresUsed` says its command has scopes of its own. PURE. */
const isHeldWhole = ({ detached, name, coresUsed }: Lease): boolean => detached === true || name === BREAK_CHECK_LEASE || coresUsed?.hasParts === true;

/** Whether `lease` took what was free and cannot give it back: its caller named no cores, and it is one of `budget acquire` or a break check runs inside it. PURE. */
export const isKeeping = (lease: Lease): boolean => !isNamed(lease) && (lease.detached === true || lease.coresUsed?.hasParts === true);

/** `lease`, inside which a break check runs, which keeps from now on the cores it holds, or `most` of them where it did not say at its start that it would keep any; null for one that the board does not make smaller: one of named cores, a break check's own, a parked one, or an elastic one that is not wide, whose holder asks for its share. PURE. */
export function keptFor(lease: Lease, most: number): Lease | null {
  const { elastic, ...fixed } = lease;
  const isAsking = elastic !== undefined && !isWide(lease);
  if (isAsking || isNeverShrunk(lease)) return null;
  const jobs = lease.coresUsed?.hasParts === true ? lease.jobs : Math.min(lease.jobs, most);
  return { ...fixed, jobs, coresUsed: { jobs, hasParts: true } };
}

/** Whether the board makes `lease` no smaller whatever runs inside it: it is of named cores, a break check's own by its `name`, or `parked`. A `detached` one, of `budget acquire`, has no process that could run one inside it. PURE. */
const isNeverShrunk = (lease: Lease): boolean => isNamed(lease) || isBreakChecksOrParked(lease);

/** Whether `lease` is a break check's own by its `name`, or `parked`. PURE. */
const isBreakChecksOrParked = ({ name, parked }: Lease): boolean => name === BREAK_CHECK_LEASE || parked !== undefined;

/** Whether `lease` is elastic and names a least. PURE. */
const isNamingLeast = (lease: Lease): boolean => lease.elastic?.least !== undefined;

/** The leases of `ledger` that give cores back, each as the elastic lease it gives as: a fixed one of unnamed cores as a wide one of its own size. A parked one holds nothing, so gives nothing. PURE. */
const giversOf = (ledger: Ledger): ElasticLease[] => ledger.filter((lease) => lease.parked === undefined && (isNamingLeast(lease) || isOfUnnamedCores(lease))).map((lease) => (isElastic(lease) ? lease : fixedAsWide(lease)));

/** The caller the ask of `waiter` is: its name and holder, what it is `owed`, and, for one of a ticket the board queued itself by `isFilled`, the leases it takes from. PURE. */
const callerOf = (waiter: Waiter, owed: Wanted, isFilled: IsFilled): Caller => {
  const { ask, asker: { unit }, service } = waiter;
  const { jobs, memoryBytes } = owed;
  const isPaidBy = (lease: Lease): boolean => isOfUnnamedCores(lease) || isFilled(lease.unit);
  return { label: `${ask.name} (${holderLabel({ unit, ...(service !== null && { service }) })})`, jobs, memoryBytes, growBackBytes: growBackOf(owed), ...(isFilled(unit) && { isPaidBy }) };
};

/** How a person reads who holds `unit`, or `service`: its ticket's key, also for a process of a ticket, else {@link holderWords}. PURE. */
export const holderLabel = ({ unit, service }: Readonly<HolderNames>): string =>
  ticketKeyOf({ unit: unit ?? "" }) ?? ticketOfService(service) ?? holderWords({ unit, ...(service !== undefined && { service }) });

/** The key of the ticket whose process the `service` is (`atomaut process start`), or null. PURE. */
const ticketOfService = (service = ""): string | null => TICKET_UNIT.exec(service)?.[1].replace("_", "-") ?? null;

/** What is called back from the leases of `look` by those of `from` who call: every one of its `rounds`, then each of its `waiters` that has waited long enough by `now`, sized by its `--min-jobs` with the `peaks`, else by `owedTo`. PURE. */
export function calledBy(look: ReadLook, from: Callers): CalledBack {
  const { rounds, waiters, now, owedTo, peaks, isFilled = NONE_FILLED } = from;
  const long = waiters.filter((waiter) => now - waiter.since >= ASK_CALLS_AFTER_MS);
  const asking = rounds.map(({ key, jobs }) => ({ label: key, jobs, memoryBytes: 0, isPaidBy: isNamingLeast }));
  const called = calledBack(look, [...asking, ...long.map((waiter) => callerOf(waiter, leastWanted(waiter, peaks) ?? owedTo(waiter), isFilled))]);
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
  const givers = giversOf(look.ledger);
  if (givers.length === 0) return NONE_CALLED;
  const free = tokensLeft(look.ledger, look.sample, look.runCores) - reserveOf(look.sample).tokens;
  const context: CallContext = { givers, free, spare: memoryRoom(look) };
  let claimed: Claimed = { counted: [], jobs: 0, memoryBytes: 0, heldBytes: heldToGrowBack(look.ledger), most: new Map() };
  for (const caller of callers) claimed = claimedWith(claimed, caller, context);
  const { counted, most } = claimed;
  if (counted.length === 0) return NONE_CALLED;
  const askers = new Map(givers.map((each) => [each.id, counted.filter((caller) => isPaying(caller, each)).map(({ label }) => label)]));
  return { most, waiting: counted.map(({ label }) => label), askers };
}

/** Whether the caller whose `isPaidBy` this is takes from `lease`: from every one when it has none. PURE. */
const isPaying = ({ isPaidBy }: Pick<Caller, "isPaidBy">, lease: Lease): boolean => isPaidBy?.(lease) ?? true;

/** What `claimed` becomes with `caller` on the host of `context`, or `claimed` again when the givers cannot satisfy it too. PURE. */
function claimedWith(claimed: Claimed, caller: Caller, context: CallContext): Claimed {
  const { givers, free, spare } = context;
  const { memoryBytes, heldBytes } = memoryWith(claimed, caller);
  const short = Math.max(0, memoryBytes - spare);
  const paying = givers.filter((each) => isNamingLeast(each) && !isWide(each));
  const freeing = short === 0 ? 0 : Math.max(0, free) + Math.ceil(short / Math.min(...paying.map((each) => each.elastic.perJobBytes)));
  const jobs = Math.max(claimed.jobs + caller.jobs, freeing);
  if (short > 0 && paying.length === 0) return claimed;
  const counted: Counted[] = [...claimed.counted, { ...(short > 0 ? shortOfMemory(caller) : caller), upTo: jobs }];
  const most = mostFor(context, counted, floorsOf(context, { counted, isShort: short > 0 }));
  return most === null ? claimed : { counted, jobs, memoryBytes, heldBytes, most };
}

/** The memory that those `claimed` and the caller of `memoryBytes`, which could grow back `growBackBytes`, take together, and what is then held to grow back: one such amount for all (HEY-658). PURE. */
function memoryWith(claimed: Claimed, { memoryBytes, growBackBytes = 0 }: Caller): Pick<Claimed, "memoryBytes" | "heldBytes"> {
  const added = Math.max(0, growBackBytes - claimed.heldBytes);
  return { memoryBytes: claimed.memoryBytes + memoryBytes + added, heldBytes: claimed.heldBytes + added };
}

/** `caller`, which is short of memory, as one that takes nothing from a lease of unnamed cores, whose memory stays booked. PURE. */
const shortOfMemory = (caller: Caller): Caller => ({ ...caller, isPaidBy: (lease) => isPaying(caller, lease) && !isOfUnnamedCores(lease) });

/** The fewest jobs each of the `givers`, beside the `free` cores, keeps beside the `counted` callers that take from it, by {@link floorOf}; one that `isShort` of memory takes no cores that would free none. PURE. */
function floorsOf({ givers, free }: CallContext, { counted, isShort }: Beside): ReadonlyMap<string, number> {
  const pool = free + givers.reduce((sum, each) => sum + each.jobs, 0);
  return new Map(givers.map((each) => [each.id, floorOf(each, { callers: counted.filter((caller) => isPaying(caller, each)).length, givers: givers.length, pool, isShort })]));
}

/** The fewest jobs `giver` keeps beside the `callers` that take from it, where the `givers` and the free cores hold `pool`: never more than it holds. With a least, that, and for several callers an equal part. Of unnamed cores, an equal part for one caller too, never under 1. A wide lease with a least keeps all beside callers that `isShort` of memory, which its cores would not free (HEY-528). PURE. */
function floorOf(giver: ElasticLease, { callers, givers, pool, isShort }: Floors): number {
  const { jobs, elastic: { least } } = giver;
  if (least !== undefined && isShort && isWide(giver)) return jobs;
  const part = Math.floor(pool / (callers + givers));
  if (least === undefined) return Math.min(jobs, Math.max(1, part));
  return Math.min(jobs, Math.max(least, callers > 1 ? part : 0));
}

/**
 * The most each of the `givers` may hold for the `counted` callers where `free` cores are free, or null when what they take is not there above the `floors`. Each caller in turn takes what is short, a core at a time from the largest it takes from, the youngest of equals;
 * what is free beyond the callers that take from a lease may be grown into by it. PURE.
 */
function mostFor({ givers, free }: CallContext, counted: readonly Counted[], floors: ReadonlyMap<string, number>): ReadonlyMap<string, number> | null {
  const owedBy = (lease: Lease): number => Math.max(0, ...counted.filter((caller) => isPaying(caller, lease)).map(({ upTo }) => upTo));
  const most = new Map(givers.map((each) => [each.id, each.jobs + Math.max(0, free - owedBy(each))]));
  const youngestFirst = givers.toSorted((a, b) => b.at - a.at);
  const short = [0, ...counted.map(({ upTo }) => Math.max(0, upTo - free))];
  const takings = counted.map((caller, index) => ({ givers: youngestFirst.filter((each) => isPaying(caller, each)), floors, cores: short[index + 1] - short[index] }));
  return takings.every((taking) => isAllTaken(most, taking)) ? most : null;
}

/** Take the `cores` of `most`, one at a time, from the `givers` above their `floors`; false when they are not all there. */
function isAllTaken(most: Map<string, number>, { givers, floors, cores }: Taking): boolean {
  for (let left = cores; left > 0; left--) if (!isOneTaken(most, givers, floors)) return false;
  return true;
}

/** Take one core of `most` from the largest of the `givers` above its floor among `floors`, the first of equals; false when none is above it. */
function isOneTaken(most: Map<string, number>, givers: readonly ElasticLease[], floors: ReadonlyMap<string, number>): boolean {
  const above = givers.filter((each) => jobsOf(most, each) > jobsOf(floors, each));
  if (above.length === 0) return false;
  const size = Math.max(...above.map((each) => jobsOf(most, each)));
  const largest = present(above.find((each) => jobsOf(most, each) === size), "the largest lease above its floor");
  most.set(largest.id, size - 1);
  return true;
}

/** The jobs that `jobs`, which has a figure for every lease that gives, has for `lease`. PURE. */
const jobsOf = (jobs: ReadonlyMap<string, number>, lease: ElasticLease): number => present(jobs.get(lease.id), "the figure of a lease that gives");

/** Each lease of `ledger` that holds more than the `next` its ask would be given, because of what is `called` back. PURE. */
export function givingBackOf(ledger: Ledger, called: CalledBack, next: NextShare): GivingBack[] {
  const over = giversOf(ledger).filter((lease) => (called.most.get(lease.id) ?? Infinity) < lease.jobs);
  const given = over.map((lease) => ({ lease, cores: lease.jobs - next(lease) })).filter(({ cores }) => cores > 0);
  return given.map(({ lease, cores }) => givingBackFrom(lease, called, cores));
}

/** What says that `lease` gives back `cores` to those `called`. PURE. */
function givingBackFrom(lease: ElasticLease, called: CalledBack, cores: number): GivingBack {
  const { id, name, unit, service } = lease;
  const names = askersOf(called, id);
  return { name, unit, ...(service !== undefined && { service }), ...(isWide(lease) && { wide: true as const }), cores, caller: names[0], more: names.length - 1 };
}

/** The line the board logs as `lease` is made smaller, to `jobs`, for those `called`. PURE. */
export function gaveBackWords(lease: Lease, jobs: number, called: CalledBack): string {
  const [first] = askersOf(called, lease.id);
  return `jobserver: ${lease.name} (${holderLabel(lease)}) gives back ${lease.jobs - jobs} of its ${lease.jobs} cores: ${first} waits`;
}

/** The line `atomaut budget` says of the lease `given`, which gives back. PURE. */
export function givingBackWords(given: GivingBack): string {
  const { name, cores, caller, more, unit, service, wide } = given;
  const items = name === BREAK_CHECK_LEASE ? "copies" : "items";
  const waits = more === 0 ? `${caller} waits` : `${caller} and ${more} more wait`;
  const when = wide === true ? "at the next look" : `after its running ${items}`;
  return `${name} (${holderLabel({ unit, ...(service !== undefined && { service }) })}) gives back ${cores} core${cores === 1 ? "" : "s"} ${when}: ${waits}`;
}
