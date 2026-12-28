// @ts-check
/**
 * The booking of a command that named no memory follows what it uses while it runs (HEY-525, `docs/adr/0039-memory-a-command-did-not-name-goes-back-while-it-runs.md`). PURE.
 *
 * ONLY THE BOOKING MOVES. What the lease is allowed, which its scope's `MemoryMax` follows, stays as it was at the start, so giving back is never why a command is stopped.
 *
 * WHAT IT KEEPS is the most its scopes held together and a margin. Half of what is booked above that goes back each {@link RETURN_EVERY_MS}; a command that grows is booked up at the next look, as far as memory is free.
 */
import { BYTES_PER_GB, isShortOfMemoryWords, memoryRoom } from "./budget.ts";
import { MARGIN } from "./booking.ts";
import { scopeBytes, isWide } from "./ledger.ts";
import type { HostSample } from "../host-pressure/sample.types.ts";
import type { Ask, Ledger, Lease, UnusedBooking, WaitingAsk } from "./index.types.ts";
import type { Booking, Peaked, ReadSeen, Returning, ReturnSeen } from "./memory-return.types.ts";

/** What marks the lease of an ask that named no `memoryBytes`, so what its command does not use goes back: none for a `detached` one, whose process is gone. PURE. */
export const givingBack = ({ memoryBytes, detached }: Ask): Pick<Lease, "givesBack"> => (memoryBytes === undefined && detached !== true ? { givesBack: true } : {});

/** How long a booking stands before a part of it goes back, the first time and each time after. */
export const RETURN_EVERY_MS = 60_000;

/** The least margin over the peak, and what is left above that figure that goes back all at once. */
const STEP_BYTES = BYTES_PER_GB / 2;
/** The least unused memory a lease is named for to an ask that waits, and how many are named. */
const NAMED_FROM_BYTES = BYTES_PER_GB;
const NAMED_MOST = 3;

/** The ledger of the `look`, on a host that can be read, each lease's peak noted and the booking of those that give back brought to what they use `now`. PURE. */
export function returnedMemory({ look, now }: ReturnSeen): Lease[] {
  const { sample } = look;
  if ("unavailable" in sample) return [...look.ledger];
  let ledger = look.ledger.map((lease) => waitedOut(withPeakSeen(lease, sample), now));
  const returning = ledger.filter(isReturning);
  for (const each of returning) {
    ledger = withMoved(ledger, followed(each, { look: { ...look, sample, ledger }, now }));
  }
  return ledger;
}

/** `ledger` with `moved` in the place of the lease of its id. PURE. */
const withMoved = (ledger: readonly Lease[], moved: Lease): Lease[] => ledger.map((lease) => (lease.id === moved.id ? moved : lease));

/** `lease` with the most its scopes have held together, by `sample`. PURE. */
function withPeakSeen(lease: Lease, sample: HostSample): Lease {
  const used = lease.scope === undefined ? null : scopeBytes(lease.scope, sample);
  return used === null || used <= (lease.peakBytes ?? -1) ? lease : { ...lease, peakBytes: used };
}

/** `lease` with its minute counted from `now` while it is parked, so it starts anew once it resumes. PURE. */
const waitedOut = (lease: Lease, now: number): Lease => (lease.parked === undefined || lease.givesBack !== true ? lease : { ...lease, stepAt: now });

/** Whether the booking of `lease` follows its command. A parked one books nothing until its run resumes (HEY-506), so it is left as it is. PURE. */
const isReturning = (lease: Lease): lease is Returning => lease.givesBack === true && lease.parked === undefined && lease.scope !== undefined && lease.peakBytes !== undefined;

/** `lease` with its booking raised on the `look`, or, when its time has come by `now`, lowered towards what it uses. PURE. */
function followed(lease: Returning, { look, now }: ReadSeen): Lease {
  const booking = bookingOf(lease);
  const { share, allowed } = booking;
  const booked = lease.memoryBytes / share;
  const kept = Math.min(allowed, Math.max(lease.peakBytes * MARGIN, lease.peakBytes + STEP_BYTES));
  if (booked < kept) return bookedAs(lease, raisedTo(lease, kept * share, look) / share, booking);
  if (booked === kept || now - (lease.stepAt ?? lease.at) < RETURN_EVERY_MS) return lease;
  const excess = booked - kept;
  return { ...bookedAs(lease, excess <= STEP_BYTES ? kept : booked - excess / 2, booking), stepAt: now };
}

/** The jobs the booking of `lease` is worked out over: an elastic one's is for the most it has held, of which it holds a share now; a wide one's is for all its workers, as a fixed one's (HEY-528). PURE. */
function bookingOf(lease: Lease): Booking {
  const { elastic, jobs, memoryBytes, allowedBytes = memoryBytes, mostJobs = jobs } = lease;
  if (elastic === undefined || isWide(lease)) return { most: 1, share: 1, allowed: allowedBytes };
  const { perJobBytes, allowedPerJobBytes = perJobBytes } = elastic;
  return { most: mostJobs, share: jobs / mostJobs, allowed: allowedPerJobBytes * mostJobs };
}

/** The bytes `lease` may be booked at on the way up to `wanted`: what it already uses is out of the free memory, and past that only what is free on `look`. PURE. */
function raisedTo(lease: Returning, wanted: number, look: ReadSeen["look"]): number {
  const used = scopeBytes(lease.scope, look.sample) ?? 0;
  return Math.min(wanted, Math.max(lease.memoryBytes, used) + memoryRoom(look));
}

/** `lease` booked at `full` bytes for the `most` jobs it has held, still `allowed` what it was. An elastic one keeps the figure for each job, which its next `share` is worked out from. PURE. */
function bookedAs(lease: Lease, full: number, { most, allowed }: Booking): Lease {
  const { elastic } = lease;
  if (elastic === undefined || isWide(lease)) return { ...lease, memoryBytes: Math.round(full), allowedBytes: Math.round(allowed) };
  const perJobBytes = full / most;
  const allowedPerJobBytes = allowed / most;
  return { ...lease, memoryBytes: Math.round(perJobBytes * lease.jobs), allowedBytes: Math.round(allowedPerJobBytes * lease.jobs), elastic: { ...elastic, perJobBytes, allowedPerJobBytes } };
}

/** Who holds memory it does not use, by `ledger`, when memory is why an ask waits, as `short` says. PURE. */
export function unusedWhenShort(short: string | null, ledger: Ledger): Pick<WaitingAsk, "unused"> {
  const unused = short !== null && isShortOfMemoryWords(short) ? unusedBookings(ledger) : [];
  return unused.length === 0 ? {} : { unused };
}

/** Whether `lease` has booked {@link NAMED_FROM_BYTES} or more above the most it used. PURE. */
const isHoldingUnused = (lease: Lease): lease is Peaked => lease.peakBytes !== undefined && lease.memoryBytes - lease.peakBytes >= NAMED_FROM_BYTES;

/** The leases of `ledger` that have booked {@link NAMED_FROM_BYTES} or more above the most they used, largest first, at most {@link NAMED_MOST}. PURE. */
export function unusedBookings(ledger: Ledger): UnusedBooking[] {
  return ledger
    .filter(isHoldingUnused)
    .map(({ name, memoryBytes, peakBytes }) => ({ name, bookedBytes: memoryBytes, peakBytes }))
    .toSorted((a, b) => b.bookedBytes - b.peakBytes - (a.bookedBytes - a.peakBytes))
    .slice(0, NAMED_MOST);
}

/** `resized`, which was `lease`, with its minute counted from `now` when it holds more jobs than ever: they have yet to take their memory. PURE. */
export function restartedWhenGrown(resized: Lease, lease: Lease, now: number): Lease {
  const isGrown = (resized.mostJobs ?? resized.jobs) > (lease.mostJobs ?? lease.jobs);
  return isGrown && resized.givesBack === true ? { ...resized, stepAt: now } : resized;
}

/** The figure the holder of a lease raises its cap by: its `allowedBytes` once its booking may have given memory back, as `givesBack` says, else its `memoryBytes`. PURE. */
export const capFigure = ({ givesBack, memoryBytes, allowedBytes = memoryBytes }: Lease): number => (givesBack === true ? allowedBytes : memoryBytes);

/** What the running rule knows of a lease, its `givesBack`, `peakBytes` and `stepAt`, for the lease that is made again in its place. PURE. */
export const returnKept = ({ givesBack, peakBytes, stepAt }: Lease): Pick<Lease, "givesBack" | "peakBytes" | "stepAt"> => ({ ...(givesBack === undefined ? {} : { givesBack }), ...(peakBytes === undefined ? {} : { peakBytes }), ...(stepAt === undefined ? {} : { stepAt }) });
