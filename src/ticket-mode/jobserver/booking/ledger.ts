// @ts-check
/**
 * The host's leases (HEY-143): who holds how many CPU tokens and how much memory, and what that leaves. PURE.
 *
 * A LEASE TAKEN BY A SERVICE (HEY-249) grows into that service's memory, so what the service has grown by is the lease's reservation in use, and the service is not held for a second time as a heavy one.
 *
 * WHAT A RUNNING BOOKING GAVE BACK IS NOT ALL LENT ON (HEY-560): the largest difference between a start booking and the present one stays free, so that run can grow back while the host keeps its floor.
 *
 * ONE TOKEN A CORE. THE LIVE RUNS HOLD TOGETHER WHAT THEY USE (`run-cores.ts`, HEY-446), and every heavy service outside the runs holds one (`host-pressure/resource-use/services.ts`). The memory pool is the live `MemAvailable` less the floor the host keeps (`floor.ts`). A reservation its holder already uses is in that figure, so only the unused part of it is held back. What a lease uses is what its scope and its process tree hold ({@link leaseBytes}, HEY-584); one whose use is not seen is held back whole.
 */
import { groupBy } from "../../../lib/values/group-by.ts";
import { serviceMemory, serviceTokens, unleasedServices } from "../../host-pressure/resource-use/services.ts";
import type { HostSample, Sample } from "../../host-pressure/sample.types.ts";
import type { Lease, Ledger, Wanted } from "../index.types.ts";
import { floorOf } from "./floor.ts";
import { isOfLease } from "./lease-parts.ts";
import type { LeaseHolder, LeaseTest, Lent, WideOf } from "./ledger.types.ts";

/**
 * A lease. `unit` is the caller's run, null for a person's shell. `scope` is the scope its command runs in, when it has one of its own. `baselineBytes` is what the holder used when the lease was given, so only what
 * it takes after counts as its reservation in use. `service` is the service outside the runs that holds it, when one does. `detached` outlives the process that asked for it.
 * `asked` is the `--jobs` it named, `single` that it is one process's total of memory, `elastic` that its holder asks again for its share, and `mostJobs` the most such a lease has held.
 * `recalled` says an elastic lease was put back by `hold` with what it started with, which its holder's next `share` corrects (HEY-339).
 * `coreCut` says the free cores and not memory cut its jobs, and `passed` that it was given past the cores kept for an ask that waits (HEY-306).
 */



/** The memory of `sample` that no lease of `ledger` and no heavy service has a claim on, over the floor the host keeps and {@link heldToGrowBack}. PURE. */
export const freeMemory = (ledger: Ledger, sample: HostSample): number =>
  Math.max(0, sample.availableBytes - floorOf(sample) - unusedBooked(ledger, sample) - serviceMemory(unleasedServices(ledger, sample.services)) - heldToGrowBack(ledger));

/** The memory the leases of `ledger` have booked and do not use by `sample`. PURE. */
export const unusedBooked = (ledger: Ledger, sample: HostSample): number => unusedInScopes(ledger, sample) + unusedByHolders(ledger, sample);

/** The most any one running lease of `ledger` could grow back: its `startBytes` less what it books now. A parked one runs nothing. PURE. */
export const heldToGrowBack = (ledger: Ledger): number => Math.max(0, ...ledger.map(({ startBytes, memoryBytes, parked }) => (startBytes === undefined || parked !== undefined ? 0 : startBytes - memoryBytes)));

/** What a lease given what is `wanted` could grow back: nothing but for one booked (`memoryBytes`) under the limit of its scope (`isLimitBooked`, `allowedBytes`, HEY-658). PURE. */
export const growBackOf = ({ memoryBytes, allowedBytes = memoryBytes, isLimitBooked }: Wanted): number => (isLimitBooked === true ? Math.max(0, allowedBytes - memoryBytes) : 0);

/** The memory that must be free to give what is `wanted` where `heldBytes` are held to grow back already: what it books, and what it could grow back over that, since one such amount is held for all ({@link heldToGrowBack}). PURE. */
export const roomNeeded = (wanted: Wanted, heldBytes: number): number => wanted.memoryBytes + Math.max(0, growBackOf(wanted) - heldBytes);

/** `ledger` with nothing held for the leases `isEnded` says are ended, for a look at what their end would free. PURE. */
export const owingNoneTo = (ledger: Ledger, isEnded: LeaseTest): Ledger => ledger.map((lease) => (isEnded(lease) ? { ...lease, startBytes: undefined } : lease));

/** Whether a booking of `ledger` has come down while its run ran, or began under the limit of its run (HEY-658), so the host's reserve is not lent for as long as that lease lives (HEY-560). PURE. */
export const isAnyLowered = (ledger: Ledger): boolean => ledger.some((lease) => lease.startBytes !== undefined);

/** The CPU tokens, of a `host`, that no lease of `ledger`, no live run's use (`runCores`) and no heavy service holds. PURE. */
export const freeTokens = (ledger: Ledger, host: Pick<HostSample, "cores" | "services">, runCores: number): number => Math.max(0, tokensLeft(ledger, host, runCores));

/** {@link freeTokens} before it is clamped, of a host's `cores` less the `ledger`, the `runCores` and its heavy `services`: below 0 when more jobs are under way than the host has cores (HEY-291). PURE. */
export const tokensLeft = (ledger: Ledger, { cores, services }: Pick<HostSample, "cores" | "services">, runCores: number): number =>
  cores - runCores - serviceTokens(unleasedServices(ledger, services)) - ledger.reduce((sum, lease) => sum + lease.jobs, 0);

/** The cores a lease may use when nobody else is booked what it lent: the `jobs` booked to it and those `lent` (HEY-616). PURE. */
export const fullJobs = ({ jobs, lent = 0 }: Pick<Lease, "jobs" | "lent">): number => jobs + lent;

/** `lease` with what it lent booked to it again. PURE. */
export const loanReturned = (lease: Lease): Lease => (lease.lent === undefined ? lease : { ...lease, jobs: fullJobs(lease), lent: undefined });

/** The jobs a lease's memory was sized for: its `mostJobs`, else what it was `parked` with, else its `jobs`. The workers added to a wide one by its `elastic` record are none, or learning would take each to hold a job's memory (HEY-552). PURE. */
export const sizedJobs = ({ mostJobs, parked, jobs, elastic }: Lease): number => (mostJobs ?? parked?.jobs ?? jobs) - (elastic?.added ?? 0);

/** Whether `lease` is a wide one: its `elastic` record names its `workers` (HEY-528). PURE. */
export const isWide = <Holder extends Pick<Lease, "elastic">>(lease: Holder): lease is WideOf<Holder> => lease.elastic?.workers !== undefined;

/** `ledger` with no lease counted past the jobs it started with: what an elastic lease holds above them is lent, and a waiting ask and the start of a run may count on it (HEY-291). PURE. */
export const heldFirm = (ledger: Ledger): Ledger => ledger.map((lease) => (lease.elastic === undefined ? lease : { ...lease, jobs: Math.min(lease.jobs, lease.elastic.startedJobs) }));

/** `ledger` as it is once every elastic lease has given back what it has on loan, its jobs and their memory: what an ask that waits is sized by (HEY-291). PURE. */
export const loansReturned = (ledger: Ledger): Ledger => ledger.map(returned);

/** `lease` with what it has on loan given back: a wide one gives back cores and keeps its memory (HEY-528). PURE. */
function returned(lease: Lease): Lease {
  const { elastic, jobs } = lease;
  if (elastic === undefined || jobs <= elastic.startedJobs) return lease;
  const memory = isWide(lease) ? {} : { memoryBytes: Math.round(elastic.startedJobs * elastic.perJobBytes) };
  return { ...lease, ...memory, jobs: elastic.startedJobs };
}


/** What the leases of `ledger` have on loan. A wide lease lends cores and no memory (HEY-528). PURE. */
export function lentBy(ledger: Ledger): Lent {
  const loans = ledger.flatMap(({ jobs, elastic }) => (elastic === undefined || jobs <= elastic.startedJobs ? [] : { jobs: jobs - elastic.startedJobs, perJobBytes: elastic.perJobBytes, isLendingMemory: !isWide({ elastic }) }));
  const paying = loans.filter((loan) => loan.isLendingMemory);
  return {
    jobs: loans.reduce((sum, loan) => sum + loan.jobs, 0),
    memoryBytes: paying.reduce((sum, loan) => sum + loan.jobs * loan.perJobBytes, 0),
    leastPerJobBytes: Math.min(...paying.map((loan) => loan.perJobBytes)),
  };
}

/** The reserved memory of the leases of `ledger` with a scope that they do not use yet by `sample`. PURE. */
function unusedInScopes(ledger: Ledger, sample: HostSample): number {
  return ledger.reduce((sum, lease) => sum + (lease.scope === undefined ? 0 : Math.max(0, lease.memoryBytes - (leaseBytes(lease, sample) ?? 0))), 0);
}

/** What the lease of `id` and `scope` uses by `sample`: its scope with its parts, and what its process tree holds beyond that (HEY-584); null when that is not seen. PURE. */
export function leaseBytes({ id, scope }: Pick<Lease, "id" | "scope">, sample: Pick<HostSample, "scopes" | "leaseUses">): number | null {
  const own = scope === undefined ? null : scopeBytes(scope, sample);
  const use = sample.leaseUses?.[id];
  if (use === undefined) return own;
  if ("unread" in use) return null;
  return use.isRunOnly === true ? own : (own ?? 0) + use.holder.bytes + use.outside.bytes;
}

/** What `scope`, with its parts, uses among the `scopes` sampled; null when none of it is seen. PURE. */
export function scopeBytes(scope: string, { scopes }: Pick<HostSample, "scopes">): number | null {
  const own = scopes.filter((each) => isOfLease(each.scope, scope));
  return own.length === 0 ? null : own.reduce((sum, each) => sum + each.bytes, 0);
}

/** The reserved memory of the leases of `ledger` with no scope of their own that their holders do not use yet in `sample`, each holder's together. PURE. */
function unusedByHolders(ledger: Ledger, sample: HostSample): number {
  const holders = groupBy(ledger.filter((lease) => lease.scope === undefined), (lease) => lease.service ?? holderOf(lease));
  return holders.values().reduce((sum, leases) => sum + unusedByHolder(ledger, sample, leases), 0);
}

/** What the `leases` of one holder of `ledger` reserve and do not use yet by `sample`: a person's shell by what each one's tree holds, a run or a service by what it has grown and what the trees hold outside it. PURE. */
function unusedByHolder(ledger: Ledger, sample: HostSample, leases: Ledger): number {
  const { service, unit } = leases[0];
  if (service === undefined && unit === null) return leases.reduce((sum, lease) => sum + Math.max(0, lease.memoryBytes - (leaseBytes(lease, sample) ?? 0)), 0);
  const outside = leases.reduce((sum, { id }) => sum + outsideBytes(sample, id), 0);
  return Math.max(0, unusedOf(leases, grownInto(ledger, sample, leases[0])) - outside);
}

/** What the tree of the lease `id` holds, by `leaseUses`, outside its holder's cgroup. PURE. */
function outsideBytes({ leaseUses }: Pick<HostSample, "leaseUses">, id: string): number {
  const use = leaseUses?.[id];
  return use === undefined || "unread" in use ? 0 : use.outside.bytes;
}

/** What the holder of a lease of `ledger` uses now, by `sample`: the memory of its `service`, else the scopes of its run `unit`. PURE. */
function grownInto(ledger: Ledger, sample: HostSample, { service, unit }: Lease): number {
  return service === undefined ? holderBytes(ledger, sample, unit) : serviceBytes(sample, service);
}

/** What the `service` uses, among the `services` sampled, or in `unreadBytes`, what it last used, when this look could not read it (HEY-553): nothing for one that is not shown yet. PURE. */
export const serviceBytes = ({ services, unreadBytes }: Pick<HostSample, "services" | "unreadBytes">, service: string): number => services.find((each) => each.service === service)?.bytes ?? unreadBytes?.[service] ?? 0;

/** What the `leases` of one holder, which uses `bytes` now, reserve and do not use yet. PURE. */
function unusedOf(leases: Ledger, bytes: number): number {
  const reserved = leases.reduce((all, lease) => all + lease.memoryBytes, 0);
  const grown = bytes - Math.min(...leases.map((lease) => lease.baselineBytes));
  return Math.max(0, reserved - Math.max(0, grown));
}

/** Who holds a lease: the run `unit`, else the process `pid`. PURE. */
export const holderOf = ({ unit, pid }: Pick<Lease, "unit" | "pid">): string => unit ?? `pid ${pid}`;

/** What the run `unit` uses, by `sample`, in the scopes that no lease of `ledger` names, which is what a lease with no scope of its own grows into. PURE. */
export function holderBytes(ledger: Ledger, sample: Pick<HostSample, "scopes">, unit: string | null): number {
  const isLeased = (scope: string): boolean => ledger.some((lease) => isOfLease(scope, lease.scope));
  return sample.scopes.filter((scope) => scope.unit === unit && !isLeased(scope.scope)).reduce((sum, scope) => sum + scope.bytes, 0);
}

/** What the holder of a new lease uses now, by `sample`: its `service`'s memory, else the scopes of its run `unit` that no lease of `ledger` names; nothing on a host that cannot be read. PURE. */
export function usedNow(ledger: Ledger, sample: Sample, { unit, service }: LeaseHolder): number {
  if ("unavailable" in sample) return 0;
  return service === null ? holderBytes(ledger, sample, unit) : serviceBytes(sample, service);
}
