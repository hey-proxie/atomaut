// @ts-check
/**
 * A core that no caller named and that its lease does not use is LENT, NOT BOOKED (HEY-616, `docs/adr/0049-a-core-nobody-named-and-nothing-uses-is-lent.md`). PURE, but for the log.
 *
 * A LEASE'S `jobs` ARE WHAT IS BOOKED TO IT, and `lent` what it may use beside them for as long as nobody else is booked those cores. So every ask is given a lent core without one word to the lender, whose
 * quota falls only then (`cpu-limits/`), and rises again once that ask ends. Memory and the workers a command was told never change.
 *
 * WHO LENDS: a lease whose caller named no `--jobs`, or whose `--jobs` atomaut set itself (`ownJobs`: the suite lease and break-check's), or who named a `--min-jobs` under it (`minJobs`). A caller's `--jobs` alone is kept
 * (ADR 0041). One whose use cannot be told lends nothing, but for its first 60 seconds (below), and so does a run's lease with no scope of its own: part of its work is counted in the run's scopes.
 *
 * ONE THAT SAID WHAT IT NEEDS IS BOOKED THAT FROM ITS START (HEY-634, `docs/adr/0050-a-stated-least-is-booked-until-more-is-used.md`): a suite's least, or the `--min-jobs` of break-check or of a caller. One still unmeasured
 * after 60 seconds is booked its cores again, as far as they are free.
 *
 * A BUSY ONE IS BOOKED ITS CORES AGAIN AT ONCE, as far as they are free, on a busy host too.
 */
import type { HostSample } from "../../host-pressure/sample.types.ts";
import { usedCoresOf } from "../booking/lease-memory.ts";
import { fullJobs, loanReturned, tokensLeft } from "../booking/ledger.ts";
import { reserveOf } from "../budget.ts";
import type { Lease, Ledger } from "../index.types.ts";
import { holderLabel } from "./called-back.ts";
import { isHeld } from "./held-back.ts";
import type { LentLine, LoanLook, LoansSeen } from "./loans.types.ts";

/** How long a lease's use is watched before it lends. */
export const LOAN_WINDOW_MS = 60_000;

const SPARE_CORES = 1;

/** A lease that uses more than this share of what is booked to it is busy. */
const BUSY_SHARE = 0.8;

const MS_PER_SECOND = 1000;

/** The cores of the host of `sample` that nothing of `ledger` is booked, no run uses (`runCores`) and no reserve keeps: what a loan can be used of. PURE. */
const spare = (ledger: Ledger, sample: HostSample, runCores: number): number => Math.max(0, tokensLeft(ledger, sample, runCores) - reserveOf(sample).tokens);

/** Whether a lease may lend: not a `single` or `detached` one, one that `asked` for no jobs, whose jobs are atomaut's (`ownJobs`) or that named its `minJobs`, and one with a `scope`, or of no run (`unit`). PURE. */
const isLender = ({ single, detached, asked, ownJobs, minJobs, scope, unit }: Lease): boolean =>
  single !== true && detached !== true && (asked === undefined || ownJobs === true || minJobs !== undefined) && (scope !== undefined || unit === null);

/** The fewest cores a lease said it needs: its `suite` least or the least of its `elastic` record, and never under the `minJobs` it named, which a suite started under it does not lower; undefined when it said none. PURE. */
const statedLeast = ({ suite, elastic, minJobs }: Lease): number | undefined => {
  const own = suite ?? elastic?.least;
  return minJobs === undefined ? own : Math.max(minJobs, own ?? minJobs);
};

/** The `lease` as it starts at `now`: one that may lend and said what it needs is booked that, with the rest lent. PURE. */
export function startingLent(lease: Lease, now: number): Lease {
  const least = statedLeast(lease);
  if (least === undefined || !isLender(lease)) return lease;
  return { ...booked(lease, least), loanSeen: { since: now, most: 0 } };
}

/** `next`, what the other rules made of `before` with all its cores returned to it, lent again: `before` keeps what it had booked, of no more than `next` can now use. PURE. */
export function lentAgain(next: Lease, before: Lease): Lease {
  if (before.lent === undefined) return next;
  const full = Math.min(next.jobs, next.elastic?.most ?? next.jobs);
  return booked({ ...next, jobs: full }, before.jobs);
}

/** `lease`, which holds all its cores, with `jobs` of them booked and the rest lent. PURE. */
function booked(lease: Lease, jobs: number): Lease {
  if (jobs >= lease.jobs) return lease;
  return { ...lease, jobs, lent: lease.jobs - jobs, mostJobs: lease.mostJobs ?? lease.jobs };
}

/** The cores of each loan of `ledger` that its lender may still use on the host of `sample`, where the live runs hold `runCores`, by its id, the oldest lease first. PURE. */
export function freeLoans(ledger: Ledger, sample: HostSample, runCores: number): ReadonlyMap<string, number> {
  let left = spare(ledger, sample, runCores);
  const lenders = ledger.filter((lease) => lease.lent !== undefined).toSorted((a, b) => a.at - b.at);
  return new Map(lenders.map(({ id, lent = 0 }) => {
    const free = Math.min(lent, left);
    left -= free;
    return [id, free];
  }));
}

/** The leases of `ledger` after the look at `sample` at `now`, beside the `runCores` of the live runs: each lends what it does not use, and a busy one is booked its free cores again, which `log` is told. */
export function lentOut({ sample, ledger, runCores, now, log }: LoansSeen): Lease[] {
  if ("unavailable" in sample) return ledger.map(unwatched);
  const leases = [...ledger];
  const lookAt = (lease: Lease): Lease => looked(lease, { sample, now, free: spare(leases, sample, runCores) });
  for (const [index, lease] of ledger.entries()) leases[index] = told(lookAt(lease), lease, log);
  return leases;
}

/** `next`, which `log` is told of when its loan is not that of `before`. */
function told(next: Lease, before: Lease, log: LoansSeen["log"]): Lease {
  if (next.lent !== before.lent) log(loanChangeWords(next));
  return next;
}

/** `lease` with all its cores booked and nothing known of its use. PURE. */
const unwatched = (lease: Lease): Lease => (lease.loanSeen === undefined && lease.lent === undefined ? lease : { ...loanReturned(lease), loanSeen: undefined });

/** `lease` after this look, at what is `seen`. A parked one books nothing and is left as it is. PURE. */
function looked(lease: Lease, seen: LoanLook): Lease {
  if (lease.parked !== undefined) return lease;
  if (!isLender(lease)) return unwatched(lease);
  const used = usedCoresOf(lease, seen.sample).usedCores;
  if (used === undefined) return unmeasured(lease, seen);
  return isBusy(lease, used, seen.sample) ? takenBack(lease, used, seen) : watched(lease, used, seen);
}

/** The lender `lease`, whose use cannot be told at `now`. One that has had no figure since it started keeps its loan for {@link LOAN_WINDOW_MS}, and then takes what is `free` of it. Any other is booked whole. PURE. */
function unmeasured(lease: Lease, { now, free }: LoanLook): Lease {
  const seen = lease.loanSeen;
  if (seen === undefined || seen.used !== undefined || statedLeast(lease) === undefined) return unwatched(lease);
  if (now - seen.since < LOAN_WINDOW_MS || lease.lent === undefined) return lease;
  const next = booked(loanReturned(lease), lease.jobs + Math.min(lease.lent, free));
  return next.lent === undefined ? { ...next, loanSeen: undefined } : next;
}

/** Whether a lease, which uses `used` cores, would use more than the `jobs` booked to it, or the quota of its `scope` stops it, by the `scopes` sampled. PURE. */
const isBusy = ({ jobs, scope }: Lease, used: number, { scopes }: HostSample): boolean => used > BUSY_SHARE * jobs || scopes.some((each) => each.scope === scope && isHeld(each));

/** The busy `lease`, which uses `used` cores, booked the cores of its loan that are `free` again, its window begun anew at `now`. PURE. */
function takenBack(lease: Lease, used: number, { now, free }: LoanLook): Lease {
  if (lease.lent === undefined) return { ...lease, loanSeen: undefined };
  const next = booked(loanReturned(lease), lease.jobs + Math.min(lease.lent, free));
  return { ...next, loanSeen: { since: now, most: used, used } };
}

/** `lease` with the `used` cores noted in its window, and once that is over at `now`, booked at what it used in it, of which it takes no more than is `free`. PURE. */
function watched(lease: Lease, used: number, { now, free }: LoanLook): Lease {
  const seen = lease.loanSeen ?? { since: now, most: 0 };
  const most = Math.max(seen.most, used);
  if (now - seen.since < LOAN_WINDOW_MS) return { ...lease, loanSeen: { ...seen, most } };
  const wanted = bookedFor(lease, most);
  const jobs = wanted < lease.jobs ? wanted : lease.jobs + Math.min(wanted - lease.jobs, free);
  return { ...booked(loanReturned(lease), jobs), loanSeen: { since: now, most: used, used: most } };
}

/** What stays booked to `lease` when it used at most `most`: that and a core, and enough that it is not busy on it, never under its least nor over what it holds. PURE. */
function bookedFor(lease: Lease, most: number): number {
  const least = statedLeast(lease) ?? 1;
  const wanted = Math.max(Math.ceil(most + SPARE_CORES), Math.ceil(most / BUSY_SHARE));
  return Math.min(fullJobs(lease), Math.max(least, wanted));
}

/** The leases of `ledger` that have cores on loan. PURE. */
export const lentLines = (ledger: Ledger): LentLine[] => ledger.flatMap(lentLine);

/** A lease as a lender, as a list of one, or none: by its `name`, `unit` and `service`, the `jobs` booked to it, those `lent`, and what was seen of its use (`loanSeen`). PURE. */
function lentLine({ name, unit, service, jobs, lent, loanSeen }: Lease): LentLine[] {
  if (lent === undefined) return [];
  const used = loanSeen?.used;
  return [{ name, unit, ...(service !== undefined && { service }), lent, of: jobs + lent, ...(used !== undefined && { used }) }];
}

/** The line `atomaut budget` prints for one of {@link lentLines}: the lease's name and holder (`who`), the cores `lent` `of` those it has, and the most it `used`, or that it starts on what it said it needs. PURE. */
export const lentLineWords = ({ lent, of, used, ...who }: LentLine): string =>
  `${who.name} (${holderLabel(who)}) has ${lent} of its ${of} cores lent: ${used === undefined ? "it starts on what it said it needs" : `it used at most ${Math.round(used * 10) / 10} in ${LOAN_WINDOW_MS / MS_PER_SECOND} s`}`;

/** What the log is told of a loan of `lease` that changed. PURE. */
function loanChangeWords(lease: Lease): string {
  const [line] = lentLine(lease);
  if (line !== undefined) return `jobserver: ${lentLineWords(line)}`;
  return `jobserver: ${lease.name} (${holderLabel(lease)}) has all its ${lease.jobs} cores booked again`;
}
