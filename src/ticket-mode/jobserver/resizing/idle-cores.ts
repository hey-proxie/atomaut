// @ts-check
/**
 * A command that named no cores gives back the cores it does not use (HEY-541, `docs/adr/0041-cores-a-command-did-not-name-go-back-while-it-runs.md`). PURE.
 *
 * THE RULE ONLY SAYS THE MOST A LEASE CAN USE (`elastic.most`). The desk's resizing of wide leases (`wide.ts`, HEY-528) changes its size, and `cpu-limits/` writes the quota. A fixed lease becomes a wide one of its own jobs when it first
 * gives some back, so its memory stays as it was.
 *
 * WHAT A LEASE USES is what its scope and its process tree use (`lease-memory.ts`, HEY-603), so one whose command works in a scope it made itself is not idle. While that cannot be told the window begins anew and nothing goes back;
 * a scope that is busy by its own figure still grows.
 *
 * WHAT IT KEEPS is the most it used in {@link IDLE_WINDOW_MS} and a margin. It grows again, a doubling at a time, when it uses nearly all it holds or its quota stops it.
 *
 * WHAT IS NOT USED IS LENT SOONER (HEY-616, `loans.ts`): this rule reads a lender with all its cores.
 *
 * A LEASE THAT NAMED ITS JOBS KEEPS THEM, and is only said to be mostly idle (one that named a `--min-jobs` under them lends above it instead, `loans.ts`). Elastic, one-process and break-check leases, those with no scope of their own, and those whose command made scopes of its own are left alone: their use cannot be told, or
 * their holder sizes them itself.
 */
import { SCOPE_WINDOW_MS } from "../../host-pressure/resource-use/scope-use.ts";
import type { HostSample, ScopeSample } from "../../host-pressure/sample.types.ts";
import { scopeCores, usedCoresOf } from "../booking/lease-memory.ts";
import { BREAK_CHECK_LEASE, isPartOfLease } from "../booking/lease-parts.ts";
import { isWide, loanReturned } from "../booking/ledger.ts";
import type { Lease, Ledger } from "../index.types.ts";
import { wideOf } from "../waiting/resumed-lease.ts";
import { holderLabel } from "./called-back.ts";
import { isHeld } from "./held-back.ts";
import type { ClosedLease, ClosedWindow, CoresUsed, IdleCores, LeaseSeen, UseSeen, WatchableLease, Watched, WideRoom } from "./idle-cores.types.ts";
import { lentAgain } from "./loans.ts";

/** How long a lease's use is watched before cores go back. */
export const IDLE_WINDOW_MS = 180_000;

const MARGIN_CORES = 1;
const MARGIN_FACTOR = 1.5;
/** How far over a whole number of cores a figure is not rounded up: one process with a little work beside it shows as slightly over 1. */
export const ROUNDING_SLACK = 0.25;

/** A scope that uses this much of what its lease holds would use more. */
const BUSY_SHARE = 0.8;

/** A lease that named its jobs is mostly idle when this share of them, or less, would do. */
const MOSTLY_IDLE_SHARE = 0.5;

const MS_PER_MINUTE = 60_000;

/** The cores a lease keeps when its scope used at most `used`: that and a margin, never under 1. PURE. */
export const keptCores = (used: number): number => Math.max(1, Math.ceil(Math.max(used + MARGIN_CORES, used * MARGIN_FACTOR) - ROUNDING_SLACK));

/** The `ledger` after the look at `sample` at the time `now`: each lease's use noted, and the most of those that named no cores brought to what they use, which `log` is told. PURE, but for the log. */
export function watchedUse({ sample, ledger, now, log }: UseSeen): Lease[] {
  if ("unavailable" in sample) return [...ledger];
  let idle = standingIdle(sample);
  return ledger.map((lease) => {
    const whole = loanReturned(lease);
    const next = looked(whole, { sample, now, log, idle });
    idle -= Math.max(0, usableOf(whole) - usableOf(next));
    return lentAgain(next, lease);
  });
}

/** The cores of a host of `cores` that stand idle, by the share `inUse`: none when that is not known. PURE. */
const standingIdle = ({ cores, inUse }: HostSample): number => (inUse === undefined ? 0 : Math.floor(cores * (1 - inUse)));

/** The most cores a lease can use: the `jobs` it holds, unless its `elastic` record says less. PURE. */
const usableOf = ({ jobs, elastic }: Lease): number => Math.min(jobs, elastic?.most ?? jobs);

/** Whether the use of `lease` can be told from its own scope and is its own to size: not for a `single` process, one of a break check by its name, or an elastic one that is not wide. PURE. */
const isWatchable = (lease: Lease): lease is WatchableLease => lease.single !== true && lease.scope !== undefined && lease.name !== BREAK_CHECK_LEASE && (lease.elastic === undefined || isWide(lease));

/** `lease` after this look, at what is `seen`. */
function looked(lease: Lease, seen: LeaseSeen): Lease {
  if (!isWatchable(lease)) return lease;
  if (lease.coresUsed?.hasParts === true || hasParts(lease, seen.sample.scopes)) return leftToParts(lease);
  if (lease.parked !== undefined) return unfigured(lease);
  const cores = usedCoresOf(lease, seen.sample).usedCores;
  if (cores === undefined) return untold(lease, seen);
  const watched = noted(lease, cores, seen.now);
  if (lease.asked !== undefined) return rolled(watched, seen.now);
  return grown(watched, seen) ?? givenBack(watched, seen);
}

/** Whether the command of the lease whose own scope is `scope` made a scope of its own among `scopes`. PURE. */
const hasParts = ({ scope }: WatchableLease, scopes: readonly ScopeSample[]): boolean => scopes.some((each) => isPartOfLease(each.scope, scope));

/** `lease` once its command made scopes of its own, which hold their own quotas: what it gave back, came back without, or did not book for what it was seen to use (HEY-581), is booked to it again at once, since its command divides what it was told at the start, and it is not watched. One that is parked is only marked, so it comes back whole (`resumed-lease.ts`), and gets the rest once it has resumed. PURE. */
function leftToParts(lease: WatchableLease): Lease {
  const { elastic, jobs, parked, coresUsed } = lease;
  if (parked !== undefined) return { ...lease, coresUsed: { ...coresUsed, jobs: coresUsed?.jobs ?? jobs, hasParts: true } };
  const left = { ...lease, coresUsed: { jobs, hasParts: true as const, ...fixedMarkOf(coresUsed) } };
  if (elastic === undefined) return left;
  const { workers } = elastic;
  const isFixed = coresUsed?.wasFixed === true;
  const had = lease.learnt?.had ?? (isFixed ? workers : (coresUsed?.gaveBack?.of ?? jobs));
  const held = Math.max(jobs, had);
  return { ...left, jobs: held, elastic: { ...elastic, most: workers, ...((isFixed || lease.learnt !== undefined) && { startedJobs: held }) } };
}

/** What says of a `record` that its lease was fixed. PURE. */
const fixedMarkOf = (record: CoresUsed | undefined): Pick<CoresUsed, "wasFixed"> => (record?.wasFixed === true ? { wasFixed: true } : {});

/** `lease` when what it uses cannot be told: it gives nothing back and its window begins anew, but it grows when its own scope alone is busy enough, since more elsewhere only adds to that: by what is `seen`. */
function untold(lease: WatchableLease, seen: LeaseSeen): Lease {
  const own = scopeCores(lease.scope, seen.sample);
  if (own.length === 0) return unfigured(lease);
  if (lease.asked !== undefined) return unfigured(unsaid(lease));
  const watched = noted(lease, own.reduce((sum, cores) => sum + cores, 0), seen.now);
  return grown(watched, seen) ?? unfigured({ ...lease, coresUsed: watched.record });
}

/** `lease`, which named its jobs, with nothing more said of what it used: a figure of before is not to be said of a lease that may be busy now. PURE. */
const unsaid = (lease: Lease): Lease => (lease.coresUsed?.last === undefined ? lease : { ...lease, coresUsed: { ...lease.coresUsed, last: undefined } });

/** `lease` when its use cannot be told or it is parked: its window begins anew. PURE. */
function unfigured(lease: Lease): Lease {
  if (lease.coresUsed === undefined) return lease;
  return { ...lease, coresUsed: { ...lease.coresUsed, since: undefined, most: undefined } };
}

/** `lease` with the `cores` its scope uses at `now` noted in the window under way, which begins anew when the lease has changed size. PURE. */
function noted(lease: WatchableLease, cores: number, now: number): Watched {
  const record = sized(lease, now);
  const { since = now, most = 0 } = record;
  return { lease, cores, record: { ...record, since, most: Math.max(most, cores) } };
}

/** The record of a lease of `jobs` whose record was `coresUsed`, at `now`: begun anew when its size changed. What it gave back is forgotten once it has all of it again. PURE. */
function sized({ jobs, coresUsed }: Lease, now: number): CoresUsed {
  if (coresUsed === undefined) return { jobs };
  const { gaveBack, ...rest } = coresUsed;
  const held = gaveBack === undefined || jobs >= gaveBack.of ? {} : { gaveBack };
  if (coresUsed.jobs === jobs) return { ...rest, ...held };
  return { jobs, resizedAt: now, ...held, ...fixedMarkOf(coresUsed) };
}

/** Whether the window that began `since` then is over at `now`. PURE. */
const isOver = ({ since }: Watched["record"], now: number): boolean => now - since >= IDLE_WINDOW_MS;

/** The lease of `watched` with its record, the window closed and a new one begun when it is over at `now`. PURE. */
function rolled(watched: Watched, now: number): Lease {
  const { lease, record } = watched;
  return { ...lease, coresUsed: isOver(record, now) ? closedWindow(watched, now) : record };
}

/** The `record` of a watched lease with its window closed and a new one begun at `now`, at the `cores` used now. PURE. */
const closedWindow = ({ record, cores }: Watched, now: number): ClosedWindow => ({ ...record, since: now, most: cores, last: record.most });

/** The lease of `watched` allowed twice as much, up to all its workers, when it has given cores back, holds all it may and would use more, as is `seen`; else null. */
function grown(watched: Watched, seen: LeaseSeen): Lease | null {
  const { lease, record, cores } = watched;
  const { elastic, jobs, name } = lease;
  if (elastic === undefined || elastic.most === undefined || !isWanting({ most: elastic.most, workers: elastic.workers }, watched, seen)) return null;
  const most = Math.min(elastic.workers, elastic.most * 2);
  seen.log(`jobserver: ${name} (${holderLabel(lease)}) is busy on its ${jobs} core${jobs === 1 ? "" : "s"}: it may grow to ${most} again`);
  return { ...lease, elastic: { ...elastic, most }, coresUsed: { ...record, since: seen.now, most: cores } };
}

/** Whether a lease of `jobs`, by the `most` and the `workers` of its elastic record, holds all it may, which is less than all its workers, and uses nearly all of that (`cores`) or is stopped by the quota of its `scope`, by the `sample`; only once its `record` says its size has stood, at `now`, as long as those figures cover. PURE. */
function isWanting({ most, workers }: WideRoom, { lease: { jobs, scope }, record, cores }: Watched, { sample, now }: LeaseSeen): boolean {
  if (most >= workers || jobs < most || now - (record.resizedAt ?? -Infinity) < SCOPE_WINDOW_MS) return false;
  return cores >= BUSY_SHARE * jobs || sample.scopes.some((each) => each.scope === scope && isHeld(each));
}

/** The lease of `watched` when its window is over, by what is `seen`: it may use what it used and a margin, giving back no more than stands idle. */
function givenBack(watched: Watched, seen: LeaseSeen): Lease {
  const { lease, record } = watched;
  if (!isOver(record, seen.now)) return rolled(watched, seen.now);
  const next = { ...lease, coresUsed: closedWindow(watched, seen.now) };
  const released = Math.min(lease.jobs - Math.max(keptCores(record.most), lease.suite ?? 0), seen.idle);
  return released > 0 ? narrowed(next, released, seen) : next;
}

/** `lease`, whose window has just closed, able to use `released` cores fewer than it holds, which is said as `seen` says. */
function narrowed(lease: ClosedLease, released: number, seen: LeaseSeen): Lease {
  const { jobs, name, coresUsed: record } = lease;
  const used = record.last;
  const elastic = { ...(lease.elastic ?? wideOf(lease)), most: jobs - released };
  const gaveBack = { of: record.gaveBack?.of ?? jobs, used };
  seen.log(`jobserver: ${name} (${holderLabel(lease)}) gave back ${released} of its ${jobs} cores: ${usedWords(used)} and named no --jobs`);
  const mark = lease.elastic === undefined ? { wasFixed: true as const } : {};
  return { ...lease, elastic, mostJobs: lease.mostJobs ?? jobs, coresUsed: { ...record, gaveBack, ...mark } };
}

/** The leases of `ledger` that gave cores back, and those that named their jobs and are mostly idle. PURE. */
export const idleLeases = (ledger: Ledger): IdleCores[] => ledger.map(loanReturned).flatMap(idleLease);

/** The lease `name` of `unit` or `service` as one that holds or uses far fewer cores, as a list of one, or none: by its `jobs`, what it `asked` (not said of atomaut's `ownJobs`, nor of one that named its `minJobs`, which it lends, `loans.ts`), whether it is `parked`, and its record `coresUsed`. PURE. */
function idleLease({ name, unit, service, jobs, asked, ownJobs, minJobs, parked, coresUsed }: Lease): IdleCores[] {
  if (parked !== undefined || coresUsed === undefined) return [];
  const { gaveBack, last } = coresUsed;
  const who = { name, unit, ...(service !== undefined && { service }) };
  if (gaveBack !== undefined && jobs < gaveBack.of) return [{ ...who, used: gaveBack.used, cores: gaveBack.of - jobs, of: gaveBack.of }];
  const isNamedByCaller = asked !== undefined && ownJobs !== true && minJobs === undefined;
  if (!isNamedByCaller || last === undefined || keptCores(last) > jobs * MOSTLY_IDLE_SHARE) return [];
  return [{ ...who, used: last, named: asked }];
}

/** `it used at most 0.9 in 3 min`, of the cores `used`. PURE. */
const usedWords = (used: number): string => `it used at most ${Math.round(used * 10) / 10} in ${IDLE_WINDOW_MS / MS_PER_MINUTE} min`;

/** The line `atomaut budget` prints for an `idle` lease. PURE. */
export function idleCoresWords(idle: IdleCores): string {
  const who = `${idle.name} (${holderLabel(idle)})`;
  if ("named" in idle) return `${who} named --jobs=${idle.named} and keeps them, but ${usedWords(idle.used).slice("it ".length)}`;
  return `${who} gave back ${idle.cores} of its ${idle.of} cores: ${usedWords(idle.used)} and named no --jobs`;
}
