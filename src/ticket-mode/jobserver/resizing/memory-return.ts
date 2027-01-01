// @ts-check
/**
 * The booking of a command follows what it uses while it runs (HEY-525, `docs/adr/0039-memory-a-command-did-not-name-goes-back-while-it-runs.md`). PURE.
 *
 * ONLY THE BOOKING MOVES. What the lease is allowed, which its scope's `MemoryMax` follows, stays as it was at the start, so giving back is never why a command is stopped.
 *
 * A COMMAND THAT NAMED ITS MEMORY gives back too, once {@link IDLE_WINDOW_MS} of its use have been watched, since naming it is how a caller says its peak comes late (HEY-658). An elastic one keeps it: its booking is a figure for each job.
 *
 * A TEST RUN BOOKED UNDER ITS LIMIT owes the difference from its start (HEY-658, {@link owedFromStart}).
 *
 * WHAT CAME BACK IS OWED (HEY-560): a lease of a fixed size keeps its `startBytes`, is booked at once what it uses above its booking, up to that, with room or without, and `ledger.ts` holds the largest such difference out of the free memory.
 *
 * WHAT IT KEEPS is the most its scopes held together in the last {@link IDLE_WINDOW_MS} and a margin (HEY-560): a test run's lint and typecheck peak in its first minutes, which its tests do not need. Until that long is watched, and for an elastic lease, whose figure is for each job, it is the most they ever held. Half of what is booked above that goes back each {@link RETURN_EVERY_MS}; a command that grows is booked up at the next look, past its start booking only as far as memory is free.
 */
import { isElasticAsk, MARGIN } from "../booking/booking.ts";
import { fullJobs, isWide, leaseBytes } from "../booking/ledger.ts";
import { BYTES_PER_GB, isShortOfMemoryWords, memoryRoom } from "../budget.ts";
import type { Ask, Lease, Ledger, UnusedBooking, WaitingAsk, Wanted } from "../index.types.ts";
import { IDLE_WINDOW_MS } from "./idle-cores.ts";
import type { Booking, Peaked, ReadSeen, Returning, ReturnSeen, UseSeen } from "./memory-return.types.ts";

/** What marks the lease of an `ask` whose command gives back what it does not use: none for a `detached` one, whose process is gone, and one that named its `memoryBytes` (`namedMemory`) only with a `scope` and no elastic lease. PURE. */
export function givingBack(ask: Ask): Pick<Lease, "givesBack" | "namedMemory"> {
  const { memoryBytes, detached, scope } = ask;
  if (detached === true) return {};
  if (memoryBytes === undefined) return { givesBack: true };
  return scope === undefined || isElasticAsk(ask) ? {} : { givesBack: true, namedMemory: true };
}

/** What a lease booked under the limit of its scope (`isLimitBooked`), its `memoryBytes` under the `allowedBytes`, owes its command from the start: that limit (HEY-658). PURE. */
export const owedFromStart = ({ memoryBytes, allowedBytes = memoryBytes, isLimitBooked }: Pick<Wanted, "memoryBytes" | "allowedBytes" | "isLimitBooked">): Pick<Lease, "startBytes"> => (isLimitBooked === true && allowedBytes > memoryBytes ? { startBytes: allowedBytes } : {});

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
  if ("unavailable" in sample) return look.ledger.map(unwatched);
  let ledger = look.ledger.map((lease) => waitedOut(withUseSeen(lease, { sample, now }), now));
  const returning = ledger.filter(isReturning);
  for (const each of returning) {
    ledger = withMoved(ledger, followed(each, { look: { ...look, sample, ledger }, now }));
  }
  return ledger;
}

/** `ledger` with `moved` in the place of the lease of its id. PURE. */
const withMoved = (ledger: readonly Lease[], moved: Lease): Lease[] => ledger.map((lease) => (lease.id === moved.id ? moved : lease));

/** `lease` with its watch ended, which a later look starts anew. PURE. */
const unwatched = ({ recent: _ended, ...lease }: Lease): Lease => lease;

/** `lease`, when it has a scope, with what it uses by `sample` ({@link leaseBytes}), taken at `now`: the most they ever held, and each look of the last {@link IDLE_WINDOW_MS}. A use that is not seen ends the watch. PURE. */
function withUseSeen(lease: Lease, { sample, now }: UseSeen): Lease {
  const { recent } = lease;
  const used = lease.scope === undefined ? null : leaseBytes(lease, sample);
  if (used === null) return unwatched(lease);
  const looks = [...(recent?.looks ?? []).filter((each) => now - each.at <= IDLE_WINDOW_MS), { at: now, bytes: used }];
  return { ...lease, peakBytes: Math.max(used, lease.peakBytes ?? 0), recent: { since: recent?.since ?? now, looks } };
}

/** `lease` with its minute and its watch counted from `now` while it is parked, so both start anew once it resumes. PURE. */
function waitedOut(lease: Lease, now: number): Lease {
  if (lease.parked === undefined || lease.givesBack !== true) return lease;
  return { ...unwatched(lease), stepAt: now };
}

/** Whether the booking of `lease` follows its command. A parked one books nothing until its run resumes (HEY-506), so it is left as it is. PURE. */
const isReturning = (lease: Lease): lease is Returning => lease.givesBack === true && lease.parked === undefined && lease.scope !== undefined && lease.peakBytes !== undefined;

/** `lease` with its booking raised on the `look`, or, when its time has come by `now`, lowered towards what it uses. PURE. */
function followed(lease: Returning, { look, now }: ReadSeen): Lease {
  const booking = bookingOf(lease);
  const { share, allowed } = booking;
  const booked = lease.memoryBytes / share;
  const needed = neededBytes(lease, now);
  const kept = Math.min(allowed, keptOver(needed));
  if (booked < kept) return bookedAs(lease, grownTo(lease, kept * share, look) / share, booking);
  if (booked === kept || now - (lease.stepAt ?? lease.at) < RETURN_EVERY_MS || isNamedUnwatched(lease, now)) return lease;
  const excess = booked - kept;
  return { ...bookedAs(lease, excess <= STEP_BYTES ? kept : booked - excess / 2, booking), stepAt: now, ...startKept(lease) };
}

/** Whether a lease's command named its memory (`namedMemory`) and its `recent` use has not been watched for {@link IDLE_WINDOW_MS} by `now`, so nothing of it goes back yet. PURE. */
const isNamedUnwatched = ({ namedMemory, recent }: Lease, now: number): boolean => namedMemory === true && (recent === undefined || now - recent.since < IDLE_WINDOW_MS);

/** What `lease`, about to come down, owes its command again: its start booking. An elastic one owes none, since it grows by asking. PURE. */
const startKept = (lease: Lease): Pick<Lease, "startBytes"> => (lease.elastic === undefined || isWide(lease) ? { startBytes: lease.startBytes ?? lease.memoryBytes } : {});

/** The bytes `lease` is booked at on the way up to `wanted`: what it uses on `look` above its booking is booked with room or without, up to its start booking, and the rest as {@link raisedTo}. PURE. */
function grownTo(lease: Returning, wanted: number, look: ReadSeen["look"]): number {
  const used = leaseBytes(lease, look.sample) ?? 0;
  const owed = used > lease.memoryBytes ? Math.min(wanted, lease.startBytes ?? 0, keptOver(used)) : 0;
  return Math.max(owed, raisedTo(lease, wanted, look));
}

/** What is booked for `bytes` used: them and the margin, at least {@link STEP_BYTES}. PURE. */
const keptOver = (bytes: number): number => Math.max(bytes * MARGIN, bytes + STEP_BYTES);

/** The bytes the booking of `lease` is kept over at `now`: the most used in the last {@link IDLE_WINDOW_MS} once that long is watched, else, and for an elastic lease, the most ever used. PURE. */
function neededBytes(lease: Returning, now: number): number {
  const { recent, elastic, peakBytes } = lease;
  const isForEachJob = elastic !== undefined && !isWide(lease);
  if (isForEachJob || recent === undefined || now - recent.since < IDLE_WINDOW_MS) return peakBytes;
  return Math.max(...recent.looks.map((each) => each.bytes));
}

/** The jobs the booking of `lease` is worked out over: an elastic one's is for the most it has held, of which it holds a share now; a wide one's is for all its workers, as a fixed one's (HEY-528). PURE. */
function bookingOf(lease: Lease): Booking {
  const jobs = fullJobs(lease);
  const { elastic, memoryBytes, allowedBytes = memoryBytes, mostJobs = jobs } = lease;
  if (elastic === undefined || isWide(lease)) return { most: 1, share: 1, allowed: allowedBytes };
  const { perJobBytes, allowedPerJobBytes = perJobBytes } = elastic;
  return { most: mostJobs, share: jobs / mostJobs, allowed: allowedPerJobBytes * mostJobs };
}

/** The bytes `lease` may be booked at on the way up to `wanted`: what it already uses is out of the free memory, and past that only what is free on `look`. PURE. */
function raisedTo(lease: Returning, wanted: number, look: ReadSeen["look"]): number {
  const used = leaseBytes(lease, look.sample) ?? 0;
  return Math.min(wanted, Math.max(lease.memoryBytes, used) + memoryRoom(look));
}

/** `lease` booked at `full` bytes for the `most` jobs it has held, still `allowed` what it was. An elastic one keeps the figure for each job, which its next `share` is worked out from. PURE. */
function bookedAs(lease: Lease, full: number, { most, allowed }: Booking): Lease {
  const { elastic } = lease;
  if (elastic === undefined || isWide(lease)) return { ...lease, memoryBytes: Math.round(full), allowedBytes: Math.round(allowed) };
  const perJobBytes = full / most;
  const allowedPerJobBytes = allowed / most;
  const jobs = fullJobs(lease);
  return { ...lease, memoryBytes: Math.round(perJobBytes * jobs), allowedBytes: Math.round(allowedPerJobBytes * jobs), elastic: { ...elastic, perJobBytes, allowedPerJobBytes } };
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

/** What the running rule knows of a lease, its `givesBack`, `peakBytes`, `startBytes` and `stepAt`, for the lease that is made again in its place. PURE. */
export const returnKept = ({ givesBack, peakBytes, startBytes, stepAt }: Lease): Pick<Lease, "givesBack" | "peakBytes" | "startBytes" | "stepAt"> => ({ ...(givesBack !== undefined && { givesBack }), ...(peakBytes !== undefined && { peakBytes }), ...(startBytes !== undefined && { startBytes }), ...(stepAt !== undefined && { stepAt }) });
