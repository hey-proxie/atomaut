// @ts-check
/**
 * The booking of a command that named no memory follows what it uses while it runs (HEY-525, `docs/adr/0039-memory-a-command-did-not-name-goes-back-while-it-runs.md`). PURE.
 *
 * ONLY THE BOOKING MOVES. What the lease is allowed, which its scope's `MemoryMax` follows, stays as it was at the start, so giving back is never why a command is stopped.
 *
 * WHAT IT KEEPS is the most its scopes held together and a margin. Half of what is booked above that goes back each {@link RETURN_EVERY_MS}; a command that grows is booked up at the next look, as far as memory is free.
 */
import { BYTES_PER_GB, memoryRoom } from "./budget.ts";
import { isOfLease } from "./lease-parts.ts";
import type { Ask } from "./index.types.ts";
import type { HostSample } from "../host-pressure/sample.types.ts";
import type { Ledger, Lease, UnusedBooking } from "./index.types.ts";
import type { Returning, ReturnSeen } from "./memory-return.types.ts";

/** What marks the lease of an `ask` that named no memory, so what its command does not use goes back: none for a detached one, whose process is gone. PURE. */
export const givingBack = ({ memoryBytes, detached }: Ask): Pick<Lease, "givesBack"> => (memoryBytes === undefined && detached !== true ? { givesBack: true } : {});

/** How long a booking stands before a part of it goes back, the first time and each time after. */
export const RETURN_EVERY_MS = 60_000;

const MARGIN = 1.2;
/** The least margin over the peak, and what is left above that figure that goes back all at once. */
const STEP_BYTES = BYTES_PER_GB / 2;
/** The least unused memory a lease is named for to an ask that waits, and how many are named. */
const NAMED_FROM_BYTES = BYTES_PER_GB;
const NAMED_MOST = 3;

/** What `scope`, with its parts, uses now by `sample`; null when none of it is seen. PURE. */
function usedBytes(scope: string, { scopes }: HostSample): number | null {
  const own = scopes.filter((each) => isOfLease(each.scope, scope));
  return own.length === 0 ? null : own.reduce((sum, each) => sum + each.bytes, 0);
}

/** `lease` with the most its scopes have held together. PURE. */
function withPeakSeen(lease: Lease, sample: HostSample): Lease {
  const used = lease.scope === undefined ? null : usedBytes(lease.scope, sample);
  return used === null || used <= (lease.peakBytes ?? -1) ? lease : { ...lease, peakBytes: used };
}

/** A parked lease books nothing until its run resumes (HEY-506), so it is left as it is. */
const isReturning = (lease: Lease): lease is Returning => lease.parked === undefined && lease.givesBack === true && lease.scope !== undefined && lease.peakBytes !== undefined;

/** `lease` with its minute counted from `now` while it is parked, so it starts anew once it resumes. PURE. */
const waitedOut = (lease: Lease, now: number): Lease => (lease.parked === undefined || lease.givesBack !== true ? lease : { ...lease, stepAt: now });

/** The ledger of the `seen` look, each lease's peak noted and the booking of those that give back brought to what they use. PURE. */
export function returnedMemory({ look, now }: ReturnSeen): Ledger {
  let ledger: Ledger = look.ledger.map((lease) => waitedOut(withPeakSeen(lease, look.sample), now));
  for (const each of ledger.filter(isReturning)) {
    const moved = followed(each, { look: { ...look, ledger }, now });
    ledger = ledger.map((lease) => (lease.id === moved.id ? moved : lease));
  }
  return ledger;
}

/** `lease` with its booking raised or, when its time has come, lowered towards what it uses. PURE. */
function followed(lease: Returning, { look, now }: ReturnSeen): Lease {
  const most = lease.elastic === undefined ? 1 : (lease.mostJobs ?? lease.jobs);
  const share = lease.elastic === undefined ? 1 : lease.jobs / most;
  const allowed = lease.elastic === undefined ? (lease.allowedBytes ?? lease.memoryBytes) : (lease.elastic.allowedPerJobBytes ?? lease.elastic.perJobBytes) * most;
  const booked = lease.memoryBytes / share;
  const kept = Math.min(allowed, Math.max(lease.peakBytes * MARGIN, lease.peakBytes + STEP_BYTES));
  if (booked < kept) return bookedAs(lease, raisedTo(lease, kept * share, look) / share, { most, allowed });
  if (now - (lease.stepAt ?? lease.at) < RETURN_EVERY_MS || booked === kept) return lease;
  const excess = booked - kept;
  return { ...bookedAs(lease, excess <= STEP_BYTES ? kept : booked - excess / 2, { most, allowed }), stepAt: now };
}

/** The bytes `lease` may be booked at on the way up to `wanted`: what it already uses is out of the free memory, and past that only what is free on `look`. PURE. */
function raisedTo(lease: Returning, wanted: number, look: ReturnSeen["look"]): number {
  const used = usedBytes(lease.scope, look.sample) ?? 0;
  return Math.min(wanted, Math.max(lease.memoryBytes, used) + memoryRoom(look));
}

/** `lease` booked at `full` bytes for the `most` jobs it has held, still `allowed` what it was. An elastic one keeps the figure for each job, which its next `share` is worked out from. PURE. */
function bookedAs(lease: Lease, full: number, { most, allowed }: Readonly<{ most: number; allowed: number }>): Lease {
  const { elastic } = lease;
  if (elastic === undefined) return { ...lease, memoryBytes: Math.round(full), allowedBytes: Math.round(allowed) };
  const perJobBytes = full / most;
  const allowedPerJobBytes = allowed / most;
  return { ...lease, memoryBytes: Math.round(perJobBytes * lease.jobs), allowedBytes: Math.round(allowedPerJobBytes * lease.jobs), elastic: { ...elastic, perJobBytes, allowedPerJobBytes } };
}

/** The leases of `ledger` that have booked {@link NAMED_FROM_BYTES} or more above the most they used, largest first, at most {@link NAMED_MOST}. PURE. */
export function unusedBookings(ledger: Ledger): UnusedBooking[] {
  return ledger
    .flatMap(({ name, memoryBytes, peakBytes }) => (peakBytes === undefined || memoryBytes - peakBytes < NAMED_FROM_BYTES ? [] : [{ name, bookedBytes: memoryBytes, peakBytes }]))
    .toSorted((a, b) => b.bookedBytes - b.peakBytes - (a.bookedBytes - a.peakBytes))
    .slice(0, NAMED_MOST);
}
