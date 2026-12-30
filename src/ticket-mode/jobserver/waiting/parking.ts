// @ts-check
/**
 * A lease whose run waits to start its suite (HEY-506, `docs/adr/0038-a-run-gives-its-cores-back-while-it-waits-for-a-suite-slot.md`, `docs/adr/0043-a-suite-starts-when-the-jobserver-leases-it-its-least-cores.md`).
 *
 * A PARKED LEASE STAYS ON THE LEDGER with 0 jobs and 0 bytes booked, and remembers what it had, which says what it is booked again as (`resumed-lease.ts`, HEY-576). Only {@link Parking} keeps anything: who has each lease parked.
 */
import { present } from "../../../lib/present.ts";
import { isWide, loanReturned } from "../booking/ledger.ts";
import type { Reply, Resumption, Waiter } from "../desk.types.ts";
import type { Lease, Ledger, ShareAnswer, Wanted } from "../index.types.ts";
import type { ParkedLease, ParkedWords, ResumeAsked } from "./parking.types.ts";
import { PASSED_OVER_MS } from "./reservation.ts";
import { isBookedWhole, resumedAs, resumedSize, resumption } from "./resumed-lease.ts";

/** Whether `lease` is parked: it has given back what it had. PURE. */
export const isParked = (lease: Lease): lease is ParkedLease => lease.parked !== undefined;

/** `lease` with nothing booked; one already parked is itself. A wide one that has grown remembers what it started with, so it does not wait for all it had (HEY-528), but one that was fixed remembers all it holds, which `unpark` books again (HEY-576). PURE. */
export function parkedLease(lease: Lease): Lease {
  if (lease.parked !== undefined) return lease;
  const whole = loanReturned(lease);
  const kept = isWide(whole) && whole.coresUsed?.wasFixed !== true ? Math.min(whole.jobs, whole.elastic.startedJobs) : whole.jobs;
  return { ...whole, jobs: 0, memoryBytes: 0, loanSeen: undefined, parked: { jobs: kept, memoryBytes: whole.memoryBytes } };
}

/** Each parked lease of `ledger`, by its name and the cores it gave back. PURE. */
export const parkedIn = (ledger: Ledger): ParkedWords[] => ledger.filter(isParked).map(({ name, parked }) => ({ name, jobs: parked.jobs }));

/** The line `atomaut budget` prints for the parked lease `name`, which gave back `jobs` cores. PURE. */
export const parkedWords = ({ name, jobs }: ParkedWords): string => `parked: ${name} gave back ${jobs} core${jobs === 1 ? "" : "s"} while its test suite waits to start`;

/** What `share` answers the holder of a `parked` elastic lease: it keeps what it has. PURE. */
export const parkedShare = (parked: NonNullable<Lease["parked"]>): ShareAnswer => ({ ok: true, ...parked, reason: "its cores are given back while its test suite waits to start: keep what you have" });

/**
 * The ask that books the parked `lease` again, asked at `now`, which `reply` is told of. It takes no fewer cores than `least`, its suite's. It counts as passed over for long since the lease began, so cores are kept for it at once (ADR 0029). PURE.
 */
export function resumingWaiter(lease: ParkedLease, reply: Reply, { now, least }: ResumeAsked): Waiter {
  const { pid, name, unit, at, service = null } = lease;
  const patience = { from: Math.min(at, now - PASSED_OVER_MS) };
  const resumes = resumptionOf(lease, least);
  const ask = { pid, name, ...(resumes.least !== undefined && { wide: true as const }) };
  return { ask, asker: { unit, pid }, reply, since: at, askedAt: now, service, patience, resumes };
}

/**
 * What booking the parked `lease` again asks for, no fewer cores than `least`, or than it gave back, when it may take fewer than it had. A wide one was told the workers to start and not its cores, so it asks for the cores it began with, however few it last
 * came back with (HEY-546). Its memory is whole either way. PURE.
 */
function resumptionOf(lease: ParkedLease, least: number): Resumption {
  const isBeganWide = isWide(lease) && lease.coresUsed?.wasFixed !== true && !isBookedWhole(lease);
  const jobs = isBeganWide ? lease.elastic.startedJobs : resumedSize(lease);
  return resumption(lease, { jobs, memoryBytes: lease.parked.memoryBytes }, Math.min(least, lease.parked.jobs));
}

/** `lease` booked at no less than its `startBytes`, so its resume asks the host for all it may grow back to and owes it nothing while parked (HEY-560). PURE. */
function owingNothing(lease: Lease): Lease {
  const { startBytes, ...rest } = lease;
  return startBytes === undefined ? lease : { ...rest, memoryBytes: Math.max(lease.memoryBytes, startBytes) };
}

/** Who has each lease parked. */
export class Parking {
  readonly #by = new Map<string, Set<object>>();

  /** `lease` as parked, as `by` asks. */
  park(lease: Lease, by: object): Lease {
    this.#by.set(lease.id, (this.#by.get(lease.id) ?? new Set()).add(by));
    return parkedLease(owingNothing(lease));
  }

  /** `lease` once `by` is gone: booked again when it had it parked and nobody else has. */
  unpark(lease: Lease, by: object): Lease {
    const parkers = this.#by.get(lease.id);
    return parkers?.delete(by) === true && parkers.size === 0 ? bookedAgain(lease) : lease;
  }

  /** The lease `id` has ended. */
  forget(id: string): void {
    this.#by.delete(id);
  }
}

/** Answer a resuming `waiter` whose lease on `ledger` has ended, or is booked again already; false while it is still parked, and for every other ask. */
export function answeredAsSettled(waiter: Waiter, ledger: Ledger): boolean {
  const { resumes, reply } = waiter;
  if (resumes === undefined) return false;
  const lease = ledger.find((each) => each.id === resumes.id);
  if (lease?.parked !== undefined) return false;
  reply(lease === undefined ? { ok: false, reason: "the lease has ended" } : { ok: true, lease });
  return true;
}

/** Book the lease of `ledger` that the resuming `waiter` asks for again, with the `jobs` it is given now, tell it, and answer the lease. */
export function bookResumed(waiter: Waiter, ledger: Ledger, { jobs }: Pick<Wanted, "jobs">): Lease {
  const parked = present(ledger.find((each) => each.id === waiter.resumes?.id), "the parked lease that is booked again");
  const least = waiter.resumes?.least;
  const booked = bookedAgain(parked);
  const lease = { ...(least === undefined ? booked : resumedAs(booked, { had: resumedSize(parked), least })), jobs };
  waiter.reply({ ok: true, lease });
  return lease;
}

/** `lease` with what it had booked again; one that is not parked is itself. PURE. */
export function bookedAgain(lease: Lease): Lease {
  const { parked, ...rest } = lease;
  return parked === undefined ? lease : { ...rest, ...parked };
}
