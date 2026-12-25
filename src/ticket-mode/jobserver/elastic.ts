// @ts-check
/**
 * What a lease whose holder asks again may have under way now, and which leases hold far less than the host could give (HEY-291, `docs/adr/0028-a-grown-lease-is-lent.md`). PURE.
 *
 * IT NEVER GOES PAST WHAT A NEW ASK WOULD BE GIVEN: what it may take is its own jobs and the cores left, which are below 0 once short work or a new run has taken what was lent to it.
 *
 * IT GROWS ONLY ON A HOST CALM FOR {@link CALM_BEFORE_GROWTH_MS}, since the load is a 1-minute average and a shorter wait would swing between growing and shrinking. Shrinking has no wait.
 */
import { type Look, memoryRoom, type ReadLook, reserveOf, type Wanted } from "./budget.ts";
import { shortReason } from "./floor.ts";
import { holderOf, type Lease, lentBy, tokensLeft } from "./ledger.ts";

export const CALM_BEFORE_GROWTH_MS = 60_000;

/** How old a lease is before it is said to hold too little. */
export const SMALL_AFTER_MS = 600_000;

/** A small lease could hold this many times its jobs, and at least this many more. */
const SMALL_FACTOR = 2;
const SMALL_GAP = 2;

/** Even a lone elastic lease is one of this many on a busy host: what makes it busy may be work that holds no lease. */
const BUSY_SHARERS = 2;

const MS_PER_MINUTE = 60_000;

/** A lease whose holder asks again. */
export type ElasticLease = Lease & Required<Pick<Lease, "elastic">>;

/** The `lease`, which is on the ledger of `look`; the jobs `owed` to asks that wait; whether the host has been calm long enough to grow (`settled`); and whether cores are `kept` for an ask that waits (HEY-306). */
export type ShareState = Readonly<{ lease: ElasticLease; look: Look; owed: number; settled: boolean; kept?: boolean }>;

/** The jobs a lease may have under way now, and why. */
export type ShareNow = Readonly<{ jobs: number; reason: string }>;

/** Whether `lease` is one whose holder asks again. PURE. */
export const isElastic = (lease: Lease): lease is ElasticLease => lease.elastic !== undefined;

/** The jobs the lease of `state` may have under way now: never under 1, and never over the most it can use. PURE. */
export function shareNow(state: ShareState): ShareNow {
  const { jobs, reason } = unbounded(state);
  return { jobs: Math.max(1, Math.min(jobs, mostOf(state.lease))), reason };
}

/** The most jobs a lease can use, by its `elastic` record. PURE. */
const mostOf = ({ elastic }: ElasticLease): number => elastic.most ?? Number.POSITIVE_INFINITY;

/** {@link shareNow} of `state` before its bounds. PURE. */
function unbounded(state: ShareState): ShareNow {
  const { sample, state: pressure } = state.look;
  if ("unavailable" in sample || pressure === null) return { jobs: state.lease.jobs, reason: "the host cannot be read: keep what you have" };
  if (pressure.state === "pressure") return { jobs: 1, reason: `the host is under pressure (${pressure.why})` };
  const short = shortReason(sample);
  if (short !== null) return { jobs: 1, reason: short };
  const read = { ...state.look, sample };
  return pressure.state === "busy" ? busyShare(state, read, pressure.why) : calmShare(state, read);
}

/** The cores that no lease of `ledger`, none of the `runs`, no service and not the reserve holds on the host of `sample`, below 0 when more are under way than that. PURE. */
const coresLeft = ({ ledger, sample, runs }: ReadLook): number => tokensLeft(ledger, sample, runs) - reserveOf(sample).tokens;

/** The share of the lease of `state` on the host of `look`, busy for `why`: a fair share among the holders, and never more than it has. PURE. */
function busyShare(state: ShareState, look: ReadLook, why: string): ShareNow {
  const { lease } = state;
  const sharers = Math.max(BUSY_SHARERS, new Set([...look.ledger, lease].map(holderOf)).size);
  const alone = Math.max(0, lease.jobs + coresLeft(look));
  return { jobs: Math.min(lease.jobs, Math.floor(alone / sharers), fairPart(state, look)), reason: `busy (${why}): a fair share among ${sharers}, and no growth` };
}

/** The share of the lease of `state` on the calm host of `look`: its part of what the elastic leases may hold, grown only once the calm has settled and only as far as memory holds. PURE. */
function calmShare(state: ShareState, look: ReadLook): ShareNow {
  const { lease, settled } = state;
  const part = Math.min(lease.jobs + coresLeft(look), fairPart(state, look));
  if (part <= lease.jobs) return { jobs: part, reason: "calm: your part of what is free" };
  if (state.kept === true) return { jobs: lease.jobs, reason: "cores are kept for an ask that waits: no growth" };
  if (!settled) return { jobs: lease.jobs, reason: `calm for under ${CALM_BEFORE_GROWTH_MS / 1000} s: no growth yet` };
  return { jobs: Math.min(part, Math.max(lease.jobs, mostInMemory(lease, look))), reason: "calm: your part of what is free, as far as memory holds" };
}

/** The most jobs that a lease's `memoryBytes`, at the figure of its `elastic` record, and what is free on `look` hold together, since every job of a resized lease is reserved at its figure. PURE. */
const mostInMemory = ({ memoryBytes, elastic }: ElasticLease, look: ReadLook): number => Math.floor((memoryBytes + memoryRoom(look)) / elastic.perJobBytes);

/** How many more jobs of `perJobBytes` each the memory of `look` holds. PURE. */
const memoryJobs = (look: ReadLook, perJobBytes: number): number => Math.floor(memoryRoom(look) / perJobBytes);

/** The part of `lease` when the cores left on `look` and those of every elastic lease, less the `owed` jobs, are shared evenly: one that can use less leaves the rest, and a remainder goes to the oldest. PURE. */
function fairPart({ lease, owed }: ShareState, look: ReadLook): number {
  const sharing = look.ledger.filter(isElastic).sort((a, b) => a.at - b.at);
  const pool = coresLeft(look) + sharing.reduce((sum, each) => sum + each.jobs, 0) - owed;
  return evenParts(sharing, Math.max(0, pool)).get(lease.id) ?? 0;
}

/** `pool` cores shared among `leases`, oldest first, each to the most it can use. PURE. */
function evenParts(leases: readonly ElasticLease[], pool: number): ReadonlyMap<string, number> {
  const smallestFirst = [...leases].sort((a, b) => mostOf(a) - mostOf(b));
  const parts = new Map<string, number>();
  let left = pool;
  for (const [index, each] of smallestFirst.entries()) {
    parts.set(each.id, Math.min(mostOf(each), Math.ceil(left / (smallestFirst.length - index))));
    left -= parts.get(each.id)!;
  }
  return parts;
}

/**
 * The jobs owed to the `waiting` asks, in the order they asked, on the host of `look`: each that the cores left and those lent can cover, and whose memory fits once what is lent is given back. One whose memory is
 * short is owed as many jobs as free it. One too large for all that is owed nothing, so no core stands idle for it. PURE.
 */
export function owedJobs(waiting: readonly Wanted[], look: ReadLook): number {
  const lent = lentBy(look.ledger);
  const cover = coresLeft(look) + lent.jobs;
  const spare = memoryRoom(look);
  return waiting.reduce((owed, { jobs, memoryBytes }) => {
    const short = Math.max(0, owed.bytes + memoryBytes - spare);
    if (short > lent.memoryBytes) return owed;
    const freeing = short === 0 ? 0 : Math.max(0, coresLeft(look)) + Math.ceil(short / lent.leastPerJobBytes);
    const total = Math.max(owed.jobs + jobs, freeing);
    return total > cover ? owed : { jobs: total, bytes: owed.bytes + memoryBytes };
  }, { jobs: 0, bytes: 0 }).jobs;
}

/** A lease that holds far less than the host could give, with how long it has been held. */
export type SmallLease = Readonly<{ id: string; name: string; unit: string | null; service?: string; jobs: number; heldMinutes: number; couldHold: number }>;

/** The host as `look` reads it, whether its calm has settled, and the time `now`. */
export type SmallSeen = Readonly<{ look: Look; settled: boolean; now: number }>;

/** The leases of `look` that hold far less than they could at `now`: none unless the host has been calm for a while (`settled`). PURE. */
export function smallLeases({ look, settled, now }: SmallSeen): SmallLease[] {
  const { sample } = look;
  if (!settled || "unavailable" in sample || look.state?.state !== "calm") return [];
  const read = { ...look, sample };
  return read.ledger.filter((lease) => lease.single !== true && now - lease.at >= SMALL_AFTER_MS).flatMap((lease) => smallOne(lease, read, now));
}

/** `lease` as a small one on `look` at `now`, or nothing when it holds enough. PURE. */
function smallOne(lease: Lease, look: ReadLook, now: number): SmallLease[] {
  const { id, name, unit, service, jobs, at } = lease;
  const couldHold = couldHoldOf(lease, look);
  if (couldHold < jobs * SMALL_FACTOR || couldHold < jobs + SMALL_GAP) return [];
  return [{ id, name, unit, jobs, heldMinutes: Math.floor((now - at) / MS_PER_MINUTE), couldHold, ...(service === undefined ? {} : { service }) }];
}

/** The jobs a lease of `jobs` and `memoryBytes` could hold with the cores and memory free on `look`, no more than it `asked` for or can use from now on; an `elastic` one says what each takes. PURE. */
function couldHoldOf({ jobs, memoryBytes, asked, elastic }: Lease, look: ReadLook): number {
  const perJob = elastic?.perJobBytes ?? memoryBytes / jobs;
  const more = Math.max(0, Math.min(coresLeft(look), memoryJobs(look, perJob)));
  return Math.min(jobs + more, asked ?? Number.POSITIVE_INFINITY, elastic?.most ?? Number.POSITIVE_INFINITY);
}

/** What says a lease of `jobs`, held for `heldMinutes`, is too small beside what it `couldHold`, after its name and holder. PURE. */
export const smallWords = ({ jobs, heldMinutes, couldHold }: Pick<SmallLease, "jobs" | "heldMinutes" | "couldHold">): string =>
  `has held ${jobs} job${jobs === 1 ? "" : "s"} for ${heldMinutes} min and could hold ${couldHold}`;

/** Who holds a lease, for a person to read: its run's `unit`, else its `service`, else a shell. PURE. */
export const holderWords = ({ unit, service }: Readonly<{ unit: string | null; service?: string }>): string => unit ?? service ?? "a person's shell";

/** `lease` with the most it can use from now on set by `jobs`, when named: never over the `--jobs` it asked for. PURE. */
export function withMost(lease: ElasticLease, jobs: number | undefined): ElasticLease {
  return jobs === undefined ? lease : { ...lease, elastic: { ...lease.elastic, most: Math.min(jobs, lease.asked ?? jobs) } };
}

/** `lease` holding `jobs`, with their memory, and the most it has held. A lease that keeps its jobs keeps its memory. PURE. */
export function resizedTo(lease: ElasticLease, jobs: number): ElasticLease {
  if (jobs === lease.jobs) return lease;
  return { ...lease, jobs, memoryBytes: Math.round(jobs * lease.elastic.perJobBytes), mostJobs: Math.max(lease.mostJobs ?? lease.jobs, jobs) };
}
