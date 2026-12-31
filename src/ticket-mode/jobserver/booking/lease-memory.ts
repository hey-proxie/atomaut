// @ts-check
/**
 * What each lease has booked beside what it uses, as `atomaut budget`, `GET /api/budget` and the board's figures say it (HEY-560). PURE.
 *
 * A USE THAT CANNOT BE SEEN IS LEFT OUT, never 0: a lease whose scope and process tree this look did not see or could not read, and a host that cannot be read, have none (HEY-584). So has the CPU of a lease some of whose tree's
 * CPU time cannot be told (HEY-603).
 *
 * A RUN'S LEASE WITH NO SCOPE WHOSE PROCESSES ARE ALL IN THE RUN'S OWN SCOPES, as a reviewer's, SHOWS WHAT THEY HOLD (HEY-610). The ledger counts that in the run's growth, so {@link leaseBytes} leaves it out and only what is said has it.
 */
import type { HostSample, Sample } from "../../host-pressure/sample.types.ts";
import { gigabytes } from "../budget.ts";
import type { Lease, Ledger } from "../index.types.ts";
import { holderWords } from "../resizing/elastic.ts";
import { isParked } from "../waiting/parking.ts";
import type { LeaseCores, LeaseMemory } from "./lease-memory.types.ts";
import { isOfLease } from "./lease-parts.ts";
import { leaseBytes } from "./ledger.ts";

/** The booked and used memory of each lease of `ledger` that is not parked, by `sample`. PURE. */
export function leaseMemory(ledger: Ledger, sample: Sample): LeaseMemory[] {
  return ledger.filter((lease) => !isParked(lease)).map((lease) => {
    const { name, unit, service, memoryBytes } = lease;
    return { name, unit, ...(service !== undefined && { service }), bookedBytes: memoryBytes, ...usedOf(lease, sample) };
  });
}

/** What `lease` uses by `sample` ({@link leaseBytes}), as `usedBytes`, or nothing when that cannot be seen. PURE. */
export function usedOf(lease: Pick<Lease, "id" | "scope">, sample: Sample): Pick<LeaseMemory, "usedBytes"> {
  const used = "unavailable" in sample ? null : withInRun(lease, sample);
  return used === null ? {} : { usedBytes: used };
}

/** What `lease` uses by `sample`, or for one that only its run's own scopes hold, what its processes hold there; null when neither is seen. PURE. */
function withInRun(lease: Pick<Lease, "id" | "scope">, sample: HostSample): number | null {
  const use = sample.leaseUses?.[lease.id];
  const isRunOnly = use !== undefined && !("unread" in use) && use.isRunOnly === true;
  return leaseBytes(lease, sample) ?? (isRunOnly ? (use.inRun?.bytes ?? null) : null);
}

/** The cores that the `scope` of the lease `id` and its parts use by `sample`, with those its process tree uses elsewhere, as `usedCores`, or nothing when that cannot be seen. A scope that is gone, as one whose command moved itself to a new one (HEY-634), leaves the tree's figure to stand for it. PURE. */
export function usedCoresOf({ id, scope }: Pick<Lease, "id" | "scope">, sample: Sample): LeaseCores {
  if ("unavailable" in sample) return {};
  const elsewhere = sample.treeCores?.[id];
  const own = scope === undefined ? [] : scopeCores(scope, sample);
  const isScopeUnfigured = own.length === 0 && sample.scopes.some((each) => isOfLease(each.scope, scope));
  if (elsewhere === "unseen" || isScopeUnfigured) return {};
  const figures = elsewhere === undefined ? own : [...own, elsewhere];
  return figures.length === 0 ? {} : { usedCores: figures.reduce((sum, cores) => sum + cores, 0) };
}

/** The cores of `scope` and each of its parts that has a figure among the `scopes` of a sample. PURE. */
export const scopeCores = (scope: string, { scopes }: Pick<HostSample, "scopes">): number[] => scopes.filter((each) => isOfLease(each.scope, scope)).flatMap(({ cores }) => (cores === undefined ? [] : cores));

/** The line `atomaut budget` prints for the lease of `name`, held by the run `unit` or the `service`: its `bookedBytes`, and its `usedBytes` when they are seen. PURE. */
export function bookedLine({ name, unit, service, bookedBytes, usedBytes }: LeaseMemory): string {
  return `booked: ${name} (${holderWords({ unit, service })}) ${gigabytes(bookedBytes)}, ${useWords(usedBytes)}`;
}

/** What is said of the `usedBytes` of a lease. PURE. */
export const useWords = (usedBytes: number | undefined): string => (usedBytes === undefined ? "use not seen" : `uses ${gigabytes(usedBytes)}`);
