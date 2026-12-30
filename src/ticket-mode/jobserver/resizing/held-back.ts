// @ts-check
/**
 * The leases their CPU quota holds back (HEY-501). PURE.
 *
 * THROTTLED, NOT BUSY, IS THE TEST: a program with one busy thread uses all of its one core and wants no more. A lease is held back when its own scope, or a part of it (`lease-parts.ts`), was stopped by its quota in at least
 * half of the periods of the last looks.
 */
import type { ScopeSample } from "../../host-pressure/sample.types.ts";
import { isOfLease } from "../booking/lease-parts.ts";
import type { Lease, Ledger } from "../index.types.ts";
import { holderWords } from "./elastic.ts";
import type { HeldBack } from "./held-back.types.ts";

const HELD_SHARE = 0.5;

/** Whether the quota of `scope` stopped it in at least half of the periods of the last looks. PURE. */
export const isHeld = (scope: ScopeSample): boolean => (scope.throttledShare ?? 0) >= HELD_SHARE;

/** The leases of `ledger` that a quota holds back, on the `scopes` of a sample, each with the cores it is held to: its own scope's quota when that is throttled, else its jobs. PURE. */
export const heldBackLeases = (ledger: Ledger, scopes: readonly ScopeSample[]): HeldBack[] => ledger.flatMap((lease) => heldBackLease(lease, scopes));

/** `lease` as held back on `scopes`, as a list of one, or none when no quota holds it back. PURE. */
function heldBackLease(lease: Lease, scopes: readonly ScopeSample[]): HeldBack[] {
  const { name, unit, service, scope, jobs } = lease;
  if (scope === undefined || lease.parked !== undefined) return [];
  const held = scopes.filter((each) => isOfLease(each.scope, scope) && isHeld(each));
  if (held.length === 0) return [];
  const own = held.find((each) => each.scope === scope);
  return [{ name, unit, ...(service !== undefined && { service }), cores: own?.quota ?? jobs }];
}

/** The line `atomaut budget` prints for the lease `name`, held to `cores` by its quota, and its `holder`. PURE. */
export const heldBackWords = ({ name, cores, ...holder }: HeldBack): string => `${name} (${holderWords(holder)}) is held back by its CPU quota of ${cores} core${cores === 1 ? "" : "s"}`;
