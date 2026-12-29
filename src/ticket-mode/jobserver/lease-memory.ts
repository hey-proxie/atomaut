// @ts-check
/**
 * What each lease has booked beside what it uses, as `atomaut budget`, `GET /api/budget` and the board's figures say it (HEY-560). PURE.
 *
 * A USE THAT CANNOT BE SEEN IS LEFT OUT, never 0: a lease with no scope of its own, a scope this look did not see and a host that cannot be read have none.
 */
import type { Sample } from "../host-pressure/sample.types.ts";
import { gigabytes } from "./budget.ts";
import { holderWords } from "./elastic.ts";
import type { Lease, Ledger } from "./index.types.ts";
import type { LeaseCores, LeaseMemory } from "./lease-memory.types.ts";
import { isOfLease } from "./lease-parts.ts";
import { scopeBytes } from "./ledger.ts";
import { isParked } from "./parking.ts";

/** The booked and used memory of each lease of `ledger` that is not parked, by `sample`. PURE. */
export function leaseMemory(ledger: Ledger, sample: Sample): LeaseMemory[] {
  return ledger.filter((lease) => !isParked(lease)).map((lease) => {
    const { name, unit, service, memoryBytes } = lease;
    return { name, unit, ...(service !== undefined && { service }), bookedBytes: memoryBytes, ...usedOf(lease, sample) };
  });
}

/** What the `scope` of a lease and its parts hold by `sample`, as `usedBytes`, or nothing when that cannot be seen. PURE. */
export function usedOf({ scope }: Pick<Lease, "scope">, sample: Sample): Pick<LeaseMemory, "usedBytes"> {
  const used = scope === undefined || "unavailable" in sample ? null : scopeBytes(scope, sample);
  return used === null ? {} : { usedBytes: used };
}

/** The cores that the `scope` of a lease and its parts use by `sample`, as `usedCores`, or nothing when that cannot be seen. PURE. */
export function usedCoresOf({ scope }: Pick<Lease, "scope">, sample: Sample): LeaseCores {
  if (scope === undefined || "unavailable" in sample) return {};
  const figures = sample.scopes.filter((each) => isOfLease(each.scope, scope)).flatMap(({ cores }) => (cores === undefined ? [] : cores));
  return figures.length === 0 ? {} : { usedCores: figures.reduce((sum, cores) => sum + cores, 0) };
}

/** The line `atomaut budget` prints for the lease of `name`, held by the run `unit` or the `service`: its `bookedBytes`, and its `usedBytes` when they are seen. PURE. */
export function bookedLine({ name, unit, service, bookedBytes, usedBytes }: LeaseMemory): string {
  return `booked: ${name} (${holderWords({ unit, service })}) ${gigabytes(bookedBytes)}, ${useWords(usedBytes)}`;
}

/** What is said of the `usedBytes` of a lease. PURE. */
export const useWords = (usedBytes: number | undefined): string => (usedBytes === undefined ? "use not seen" : `uses ${gigabytes(usedBytes)}`);
