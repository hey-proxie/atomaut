// @ts-check
/**
 * The host's leases (HEY-143): who holds how many CPU tokens and how much memory, and what that leaves. PURE.
 *
 * A LEASE TAKEN BY A SERVICE (HEY-249) grows into that service's memory, so what the service has grown by is the lease's reservation in use, and the service is not held for a second time as a heavy one.
 *
 * ONE TOKEN A CORE, AND EVERY LIVE RUN HOLDS ONE, as does every heavy service outside the runs (`host-pressure/services.ts`). The memory pool is the live `MemAvailable` less the floor the host keeps (`floor.ts`). A reservation its holder already uses is in that figure, so only the unused part of it is held back.
 */
import { groupBy } from "../../lib/group-by.ts";
import type { HostSample } from "../host-pressure/sample.ts";
import { serviceMemory, serviceTokens, unleasedServices } from "../host-pressure/services.ts";
import { floorOf } from "./floor.ts";

/**
 * A lease. `unit` is the caller's run, null for a person's shell. `scope` is the scope its command runs in, when it has one of its own. `baselineBytes` is what the holder used when the lease was given, so only what
 * it takes after counts as its reservation in use. `service` is the service outside the runs that holds it, when one does. `detached` outlives the process that asked for it.
 * `asked` is the `--jobs` it named, `single` that it is one process's total of memory, `elastic` that its holder asks again for its share, and `mostJobs` the most such a lease has held.
 * `recalled` says an elastic lease was put back by `hold` with what it started with, which its holder's next `share` corrects (HEY-339).
 * `coreCut` says the free cores and not memory cut its jobs, and `passed` that it was given past the cores kept for an ask that waits (HEY-306).
 */
export type Lease = Readonly<{ id: string; unit: string | null; name: string; jobs: number; memoryBytes: number; pid: number; at: number; scope?: string; service?: string; baselineBytes: number; detached?: true; asked?: number; single?: true; elastic?: Elastic; mostJobs?: number; coreCut?: true; passed?: true; recalled?: true }>;

/** What a lease whose holder asks again for its share (HEY-291, `elastic.ts`) started with, what each of its jobs takes, and the most it can use from now on. */
export type Elastic = Readonly<{ startedJobs: number; perJobBytes: number; most?: number }>;

export type Ledger = readonly Lease[];

/** The memory of `sample` that no lease of `ledger` and no heavy service has a claim on, over the floor the host keeps. PURE. */
export const freeMemory = (ledger: Ledger, sample: HostSample): number =>
  Math.max(0, sample.availableBytes - floorOf(sample) - unusedInScopes(ledger, sample) - unusedByHolders(ledger, sample) - serviceMemory(unleasedServices(ledger, sample.services)));

/** The CPU tokens, of a `host`, that no lease of `ledger`, none of the `runs` live runs and no heavy service holds. PURE. */
export const freeTokens = (ledger: Ledger, host: Pick<HostSample, "cores" | "services">, runs: number): number => Math.max(0, tokensLeft(ledger, host, runs));

/** {@link freeTokens} before it is clamped, of a host's `cores` less the `ledger`, the `runs` and its heavy `services`: below 0 when more jobs are under way than the host has cores (HEY-291). PURE. */
export const tokensLeft = (ledger: Ledger, { cores, services }: Pick<HostSample, "cores" | "services">, runs: number): number =>
  cores - runs - serviceTokens(unleasedServices(ledger, services)) - ledger.reduce((sum, lease) => sum + lease.jobs, 0);

/** `ledger` with no lease counted past the jobs it started with: what an elastic lease holds above them is lent, and a waiting ask and the start of a run may count on it (HEY-291). PURE. */
export const heldFirm = (ledger: Ledger): Ledger => ledger.map((lease) => (lease.elastic === undefined ? lease : { ...lease, jobs: Math.min(lease.jobs, lease.elastic.startedJobs) }));

/** `ledger` as it is once every elastic lease has given back what it has on loan, its jobs and their memory: what an ask that waits is sized by (HEY-291). PURE. */
export const loansReturned = (ledger: Ledger): Ledger =>
  ledger.map((lease) => (lease.elastic === undefined || lease.jobs <= lease.elastic.startedJobs ? lease : { ...lease, jobs: lease.elastic.startedJobs, memoryBytes: Math.round(lease.elastic.startedJobs * lease.elastic.perJobBytes) }));

/** What elastic leases hold above what they started with: the jobs, their memory, and the least one of those jobs takes. */
export type Lent = Readonly<{ jobs: number; memoryBytes: number; leastPerJobBytes: number }>;

/** What the leases of `ledger` have on loan. PURE. */
export function lentBy(ledger: Ledger): Lent {
  const loans = ledger.flatMap(({ jobs, elastic }) => (elastic === undefined || jobs <= elastic.startedJobs ? [] : [{ jobs: jobs - elastic.startedJobs, perJobBytes: elastic.perJobBytes }]));
  return {
    jobs: loans.reduce((sum, loan) => sum + loan.jobs, 0),
    memoryBytes: loans.reduce((sum, loan) => sum + loan.jobs * loan.perJobBytes, 0),
    leastPerJobBytes: Math.min(...loans.map((loan) => loan.perJobBytes)),
  };
}

/** The reserved memory of the leases of `ledger` that their scopes, among the `scopes` sampled, do not use yet. PURE. */
function unusedInScopes(ledger: Ledger, { scopes }: HostSample): number {
  const used = (scope: string): number => scopes.find((each) => each.scope === scope)?.bytes ?? 0;
  return ledger.reduce((sum, lease) => sum + (lease.scope === undefined ? 0 : Math.max(0, lease.memoryBytes - used(lease.scope))), 0);
}

/** The reserved memory of the leases of `ledger` with no scope of their own that their holders do not use yet in `sample`, each holder's together. PURE. */
function unusedByHolders(ledger: Ledger, sample: HostSample): number {
  const holders = groupBy(ledger.filter((lease) => lease.scope === undefined), (lease) => lease.service ?? holderOf(lease));
  return [...holders.values()].reduce((sum, leases) => sum + unusedOf(leases, grownInto(ledger, sample, leases[0]!)), 0);
}

/** What the holder of a lease of `ledger` uses now, by `sample`: the memory of its `service`, else the scopes of its run `unit`. PURE. */
function grownInto(ledger: Ledger, sample: HostSample, { service, unit }: Lease): number {
  return service === undefined ? holderBytes(ledger, sample, unit) : serviceBytes(sample, service);
}

/** What the `service` uses, among the `services` sampled: nothing for one that is not shown yet. PURE. */
export const serviceBytes = ({ services }: Pick<HostSample, "services">, service: string): number => services.find((each) => each.service === service)?.bytes ?? 0;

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
  const leased = new Set(ledger.map((lease) => lease.scope));
  return sample.scopes.filter((scope) => scope.unit === unit && !leased.has(scope.scope)).reduce((sum, scope) => sum + scope.bytes, 0);
}
