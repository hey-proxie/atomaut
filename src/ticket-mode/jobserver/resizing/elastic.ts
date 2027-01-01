// @ts-check
/**
 * What a lease whose holder asks again may have under way now, and which leases hold far less than the host could give (HEY-291, `docs/adr/0028-a-grown-lease-is-lent.md`). PURE.
 *
 * IT NEVER GOES PAST WHAT A NEW ASK WOULD BE GIVEN: what it may take is its own jobs and the cores left, which are below 0 once short work or a new run has taken what was lent to it.
 *
 * IT GROWS ONLY ON A HOST CALM FOR {@link CALM_BEFORE_GROWTH_MS}, since the load is a 1-minute average and a shorter wait would swing between growing and shrinking. Shrinking has no wait.
 */
import { shortReason } from "../booking/floor.ts";
import { growBackOf, heldToGrowBack, holderOf, isWide, lentBy, neededBytes, tokensLeft } from "../booking/ledger.ts";
import { memoryRoom, reserveOf } from "../budget.ts";
import type { Lease, ReadLook, SmallLease, Wanted } from "../index.types.ts";
import type { CalledBack } from "./called-back.types.ts";
import type { ElasticLease, HolderNames, IsFilled, Owed, OwedContext, ShareNow, ShareState, SmallSeen } from "./elastic.types.ts";

export const CALM_BEFORE_GROWTH_MS = 60_000;

/** How old a lease is before it is said to hold too little. */
export const SMALL_AFTER_MS = 600_000;

/** A small lease could hold this many times its jobs, and at least this many more. */
const SMALL_FACTOR = 2;
const SMALL_GAP = 2;

/** Even a lone elastic lease is one of this many on a busy host: what makes it busy may be work that holds no lease. */
const BUSY_SHARERS = 2;

const MS_PER_MINUTE = 60_000;

const NONE_FILLED: IsFilled = () => false;


/** Whether `lease` is one whose holder asks again. PURE. */
export const isElastic = (lease: Lease): lease is ElasticLease => lease.elastic !== undefined;

/** The leases that hold far less than they could, on what is `seen`: none unless the host has been calm for a while (`settled`). PURE. */
export function smallLeases(seen: SmallSeen): SmallLease[] {
  const { look, settled, now } = seen;
  const { sample } = look;
  if (!settled || "unavailable" in sample || look.state?.state !== "calm") return [];
  const read = { ...look, sample };
  return read.ledger.filter((lease) => lease.single !== true && lease.parked === undefined && lease.lent === undefined && now - lease.at >= SMALL_AFTER_MS).flatMap((lease) => smallOne(lease, read, seen));
}

/** `lease` as a small one on `read`, or nothing when it holds enough. An elastic one could hold no more than its next ask would be given, by the `look`, `settled`, `owed`, `kept`, `called` and `isFilled` of the seen, whose `now` says how long it was held. PURE. */
function smallOne(lease: Lease, read: ReadLook, { look, settled, now, owed, kept, called, isFilled }: SmallSeen): SmallLease[] {
  const { id, name, unit, service, jobs, at } = lease;
  const free = couldHoldOf(lease, read);
  const couldHold = isElastic(lease) ? Math.min(free, shareNow({ lease, look, owed, settled, kept, called, isFilled }).jobs) : free;
  if (couldHold < jobs * SMALL_FACTOR || couldHold < jobs + SMALL_GAP) return [];
  return [{ id, name, unit, jobs, heldMinutes: Math.floor((now - at) / MS_PER_MINUTE), couldHold, ...(service !== undefined && { service }) }];
}

/** The jobs a lease of `jobs` and `memoryBytes` could hold with the cores and memory free on `look`, no more than it `asked` for or can use from now on; an `elastic` one says what each takes. The workers of a wide one have their memory booked already, so only cores bound it. A booking that `givesBack`, but one of `namedMemory` from which none has gone (`startBytes`), says what the command used so far, so one more job is taken to need its share of the `allowedBytes`. PURE. */
export function couldHoldOf({ jobs, memoryBytes, allowedBytes = memoryBytes, givesBack, namedMemory, startBytes, asked = Infinity, elastic }: Lease, look: ReadLook): number {
  const isBookedByUse = givesBack === true && (namedMemory !== true || startBytes !== undefined);
  const perJob = elastic?.perJobBytes ?? (isBookedByUse ? allowedBytes : memoryBytes) / jobs;
  const isBooked = elastic?.workers !== undefined;
  const more = Math.max(0, Math.min(coresLeft(look), isBooked ? Infinity : memoryJobs(look, perJob)));
  return Math.min(jobs + more, asked, elastic?.most ?? Infinity);
}

/** The jobs the lease of `state` may have under way now: never under 1, and never over the most it can use. PURE. */
export function shareNow(state: ShareState): ShareNow {
  const { lease, called } = state;
  const { jobs, reason } = unbounded(state);
  const own = Math.max(1, Math.min(jobs, mostOf(lease)));
  const most = called?.most.get(lease.id);
  if (called !== undefined && most !== undefined && most < own) return { jobs: Math.max(1, most), reason: `cores are called back: ${askersOf(called, lease.id)[0]} waits` };
  return { jobs: own, reason };
}

/** Who takes from the lease `id` of those `called` counts: its `askers`, or else all that are `waiting`. PURE. */
export const askersOf = ({ askers, waiting }: CalledBack, id: string): readonly string[] => askers?.get(id) ?? waiting;

/** The most jobs a lease can use, by its `elastic` record. PURE. */
const mostOf = ({ elastic }: ElasticLease): number => elastic.most ?? Infinity;

/** The most of a pool that `lease` takes: one with cores on loan takes what is booked to it, since it does not use more (HEY-616). PURE. */
const takenOf = (lease: ElasticLease): number => (lease.lent === undefined ? mostOf(lease) : lease.jobs);

/** {@link shareNow} of `state` before its bounds. PURE. */
function unbounded(state: ShareState): ShareNow {
  const { sample, state: pressure } = state.look;
  if (pressure === null || "unavailable" in sample) return { jobs: state.lease.jobs, reason: "the host cannot be read: keep what you have" };
  if (pressure.state === "pressure") return { jobs: 1, reason: `the host is under pressure (${pressure.why})` };
  const short = shortReason(sample);
  if (short !== null) return { jobs: 1, reason: short };
  const read = { ...state.look, sample };
  return pressure.state === "busy" ? busyShare(state, read, pressure.why) : calmShare(state, read);
}

/** The cores that no lease of `ledger`, no live run's use (`runCores`), no service and not the reserve holds on the host of `sample`, below 0 when more are under way than that. PURE. */
const coresLeft = ({ ledger, sample, runCores }: ReadLook): number => tokensLeft(ledger, sample, runCores) - reserveOf(sample).tokens;

/** The share of the lease of `state` on the host of `look`, busy for `why`: a fair share among the holders, and never more than it has. PURE. */
function busyShare(state: ShareState, look: ReadLook, why: string): ShareNow {
  const { lease, isFilled = NONE_FILLED } = state;
  const counted = [...look.ledger, lease].filter((each) => isFilled(lease.unit) || !isFilled(each.unit));
  const sharers = Math.max(BUSY_SHARERS, new Set(counted.map(holderOf)).size);
  const alone = Math.max(0, lease.jobs + coresLeftFor(state, look));
  return { jobs: Math.min(lease.jobs, Math.floor(alone / sharers), fairPart(state, look)), reason: `busy (${why}): a fair share among ${sharers}, and no growth` };
}

/** {@link coresLeft} as the lease of `state` reads it on `look`: by `isFilled`, what is short because filled runs hold cores is not short for a `lease` that is not one of theirs, which gives them none (HEY-523). PURE. */
function coresLeftFor({ lease, isFilled = NONE_FILLED }: ShareState, look: ReadLook): number {
  const left = coresLeft(look);
  if (left >= 0 || isFilled(lease.unit)) return left;
  return Math.min(0, left + look.ledger.filter((each) => isFilled(each.unit)).reduce((sum, each) => sum + each.jobs, 0));
}

/** The share of the lease of `state` on the calm host of `look`: its part of what the elastic leases may hold, grown only once the calm has settled and only as far as memory holds. PURE. */
function calmShare(state: ShareState, look: ReadLook): ShareNow {
  const { lease, settled } = state;
  const part = Math.min(lease.jobs + coresLeftFor(state, look), fairPart(state, look));
  if (part <= lease.jobs) return { jobs: part, reason: "calm: your part of what is free" };
  if (state.kept === true) return { jobs: lease.jobs, reason: "cores are kept for an ask that waits: no growth" };
  if (!settled) return { jobs: lease.jobs, reason: `calm for under ${CALM_BEFORE_GROWTH_MS / 1000} s: no growth yet` };
  return { jobs: Math.min(part, Math.max(lease.jobs, mostInMemory(lease, look))), reason: "calm: your part of what is free, as far as memory holds" };
}

/** The most jobs that a lease's `memoryBytes`, at the figure of its `elastic` record, and what is free on `look` hold together, since every job of a resized lease is reserved at its figure; a wide one has the memory of all its workers already. PURE. */
const mostInMemory = ({ memoryBytes, elastic }: ElasticLease, look: ReadLook): number => elastic.workers ?? Math.floor((memoryBytes + memoryRoom(look)) / elastic.perJobBytes);

/** How many more jobs of `perJobBytes` each the memory of `look` holds. PURE. */
const memoryJobs = (look: ReadLook, perJobBytes: number): number => Math.floor(memoryRoom(look) / perJobBytes);

/** The part of `lease` when the cores left on `look` and those of every elastic lease, less the `owed` jobs, are shared evenly: one that can use less leaves the rest, and a remainder goes to the oldest. Those of filled runs share only what the others leave, by the `isFilled` of the `state` (HEY-523). PURE. */
function fairPart(state: ShareState, look: ReadLook): number {
  const { lease, owed, isFilled = NONE_FILLED } = state;
  const sharing = look.ledger.filter(isElastic).filter((each) => each.parked === undefined && !isKeptWhole(each, state)).toSorted((a, b) => a.at - b.at);
  const pool = Math.max(0, coresLeftFor(state, look) + sharing.reduce((sum, each) => sum + each.jobs, 0) - owed);
  const persons = evenParts(sharing.filter((each) => !isFilled(each.unit)), pool);
  if (!isFilled(lease.unit)) return persons.get(lease.id) ?? 0;
  const left = persons.values().reduce((rest, part) => rest - part, pool);
  return evenParts(sharing.filter((each) => isFilled(each.unit)), Math.max(0, left)).get(lease.id) ?? 0;
}

/** Whether `lease` gives no core in the parts `state` asks for: a wide one, beside the `asking` lease that can free memory, when the ask owed cores `isShortOfMemory` (HEY-528). PURE. */
const isKeptWhole = (lease: ElasticLease, { lease: asking, isShortOfMemory }: ShareState): boolean => isShortOfMemory === true && isWide(lease) && !isWide(asking);

/** `pool` cores shared among `leases`, oldest first, each to the most it can use. PURE. */
function evenParts(leases: readonly ElasticLease[], pool: number): ReadonlyMap<string, number> {
  const smallestFirst = leases.toSorted((a, b) => takenOf(a) - takenOf(b));
  let left = pool;
  return new Map(smallestFirst.map((each, index) => {
    const part = Math.min(takenOf(each), Math.ceil(left / (smallestFirst.length - index)));
    left -= part;
    return [each.id, part];
  }));
}

/**
 * The jobs owed to the `waiting` asks, in the order they asked, on the host of `look`: each that the cores left and those lent can cover, and whose memory fits once what is lent is given back. One whose memory is
 * short is owed as many jobs as free it. One too large for all that is owed nothing, so no core stands idle for it. PURE.
 */
export function owedJobs(waiting: readonly Wanted[], look: ReadLook): number {
  const lent = lentBy(look.ledger);
  const context: OwedContext = { look, lent, cover: coresLeft(look) + lent.jobs, spare: memoryRoom(look) };
  let owed: Owed = { jobs: 0, bytes: 0, heldBytes: heldToGrowBack(look.ledger) };
  for (const wanted of waiting) owed = owedWith(owed, wanted, context);
  return owed.jobs;
}

/** What `owed` becomes once the ask `wanted` is added, with its `jobs` and the memory it takes beside those counted ({@link neededBytes}), in the context of the host (`look`, `lent`, `cover` and `spare`), or `owed` again when the ask is passed over. PURE. */
function owedWith(owed: Owed, wanted: Wanted, { look, lent, cover, spare }: OwedContext): Owed {
  const { jobs } = wanted;
  const memoryBytes = neededBytes(wanted, owed.heldBytes);
  const short = Math.max(0, owed.bytes + memoryBytes - spare);
  if (short > lent.memoryBytes) return owed;
  const freeing = short === 0 ? 0 : Math.max(0, coresLeft(look)) + Math.ceil(short / lent.leastPerJobBytes);
  const total = Math.max(owed.jobs + jobs, freeing);
  return total > cover ? owed : { jobs: total, bytes: owed.bytes + memoryBytes, heldBytes: Math.max(owed.heldBytes, growBackOf(wanted)) };
}


/** What says a lease of `jobs`, held for `heldMinutes`, is too small beside what it `couldHold`, after its name and holder. PURE. */
export const smallWords = ({ jobs, heldMinutes, couldHold }: Pick<SmallLease, "jobs" | "heldMinutes" | "couldHold">): string =>
  `has held ${jobs} job${jobs === 1 ? "" : "s"} for ${heldMinutes} min and could hold ${couldHold}`;

/** Who holds a lease, for a person to read: its run's `unit`, else its `service`, else a shell. PURE. */
export const holderWords = ({ unit, service }: Readonly<HolderNames>): string => unit ?? service ?? "a person's shell";

/** `lease` with the most it can use from now on set by `jobs`, when named: never over the `--jobs` it asked for. PURE. */
export function withMost(lease: ElasticLease, jobs: number | undefined): ElasticLease {
  return jobs === undefined ? lease : { ...lease, elastic: { ...lease.elastic, most: Math.min(jobs, lease.asked ?? jobs) } };
}

/** `lease` holding `jobs`, with their memory, and the most it has held. A lease that keeps its jobs keeps its memory, and so does a wide one whatever it holds. PURE. */
export function resizedTo(lease: ElasticLease, jobs: number): ElasticLease {
  if (jobs === lease.jobs) return lease;
  if (isWide(lease)) return { ...lease, jobs };
  const { perJobBytes, allowedPerJobBytes } = lease.elastic;
  const allowed = allowedPerJobBytes === undefined ? {} : { allowedBytes: Math.round(jobs * allowedPerJobBytes) };
  return { ...lease, ...allowed, jobs, memoryBytes: Math.round(jobs * perJobBytes), mostJobs: Math.max(lease.mostJobs ?? lease.jobs, jobs) };
}
