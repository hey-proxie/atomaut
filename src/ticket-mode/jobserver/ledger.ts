// @ts-check
/**
 * The host's leases (HEY-143): who holds how many CPU tokens and how much memory, and what that leaves. PURE.
 *
 * ONE TOKEN A CORE, AND EVERY LIVE RUN HOLDS ONE, as does every heavy service outside the runs (`host-pressure/services.ts`). The memory pool is all of the live `MemAvailable`. A reservation its holder already uses is in that figure, so only the unused part of it is held back.
 */
import { groupBy } from "../../lib/group-by.ts";
import type { HostSample } from "../host-pressure/sample.ts";
import { serviceMemory, serviceTokens } from "../host-pressure/services.ts";

/**
 * A lease. `unit` is the caller's run, null for a person's shell. `scope` is the scope its command runs in, when it has one of its own. `baselineBytes` is what the holder used when the lease was given, so only what
 * it takes after counts as its reservation in use. `detached` outlives the process that asked for it.
 */
export type Lease = Readonly<{ id: string; unit: string | null; name: string; jobs: number; memoryBytes: number; pid: number; at: number; scope?: string; baselineBytes: number; detached?: true }>;

export type Ledger = readonly Lease[];

/** The memory of `sample` that no lease of `ledger` and no heavy service has a claim on. PURE. */
export const freeMemory = (ledger: Ledger, sample: HostSample): number =>
  Math.max(0, sample.availableBytes - unusedInScopes(ledger, sample) - unusedByHolders(ledger, sample) - serviceMemory(sample.services));

/** The CPU tokens, of a host's `cores`, that no lease of `ledger`, none of the `runs` live runs and no heavy one of its `services` holds. PURE. */
export const freeTokens = (ledger: Ledger, { cores, services }: Pick<HostSample, "cores" | "services">, runs: number): number =>
  Math.max(0, cores - runs - serviceTokens(services) - ledger.reduce((sum, lease) => sum + lease.jobs, 0));

/** The reserved memory of the leases of `ledger` that their scopes, among the `scopes` sampled, do not use yet. PURE. */
function unusedInScopes(ledger: Ledger, { scopes }: HostSample): number {
  const used = (scope: string): number => scopes.find((each) => each.scope === scope)?.bytes ?? 0;
  return ledger.reduce((sum, lease) => sum + (lease.scope === undefined ? 0 : Math.max(0, lease.memoryBytes - used(lease.scope))), 0);
}

/** The reserved memory of the leases of `ledger` with no scope of their own that their holders do not use yet in `sample`, each holder's together. PURE. */
function unusedByHolders(ledger: Ledger, sample: HostSample): number {
  const holders = groupBy(ledger.filter((lease) => lease.scope === undefined), holderOf);
  return [...holders.values()].reduce((sum, leases) => sum + unusedOf(leases, holderBytes(ledger, sample, leases[0]!.unit)), 0);
}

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
