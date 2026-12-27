// @ts-check
/**
 * How many cores the live runs hold together (HEY-446, `docs/adr/0034-a-live-run-holds-the-cores-it-uses.md`). PURE.
 *
 * A RUN HOLDS WHAT ITS SCOPES USE, not a core for being live: it mostly waits for the model. What it builds outside a lease is in its scopes, so that still counts. A leased command's scope is left out, since its lease counts it already, as are the scopes that are its parts (`lease-parts.ts`), and so is
 * what a lease with no scope of its own holds. A run with no figure yet holds one core, so a host whose scopes cannot be read is counted as before.
 */
import { groupBy } from "../../lib/values/group-by.ts";
import type { Sample, ScopeSample } from "../host-pressure/sample.types.ts";
import type { Ledger } from "./index.types.ts";
import { isPartOfLease } from "./lease-parts.ts";

/** The cores that the `runs` live runs, and whatever else runs in their slice, hold together on the host of `sample` beside the leases of `ledger`: to the nearest whole core, and never under 1 while a run is live. PURE. */
export function runCores(ledger: Ledger, sample: Sample, runs: number): number {
  if ("unavailable" in sample) return runs;
  const used = usedByUnit(ledger, sample.scopes);
  const unread = Math.max(0, runs - used.size);
  const together = used.values().reduce((sum, cores) => sum + cores, unread);
  return Math.max(runs > 0 ? 1 : 0, Math.round(together));
}

/** What each unit of `scopes` that has a figure uses outside the leases of `ledger`. PURE. */
function usedByUnit(ledger: Ledger, scopes: readonly ScopeSample[]): ReadonlyMap<string, number> {
  const leased = new Set(ledger.map((lease) => lease.scope));
  const isCounted = (scope: string): boolean => leased.has(scope) || ledger.some((lease) => lease.scope !== undefined && isPartOfLease(scope, lease.scope));
  const figured = scopes.filter((scope) => scope.cores !== undefined && !isCounted(scope.scope));
  return new Map(groupBy(figured, (scope) => scope.unit).entries().map(([unit, own]) => {
    const total = own.reduce((sum, scope) => sum + scope.cores!, 0);
    return [unit, Math.max(0, total - unscopedJobs(ledger, unit))];
  }));
}

/** The jobs of the leases of `unit` in `ledger` that have no scope of their own, whose work its scopes show. PURE. */
export const unscopedJobs = (ledger: Ledger, unit: string): number => ledger.filter((lease) => lease.unit === unit && lease.scope === undefined).reduce((sum, lease) => sum + lease.jobs, 0);
