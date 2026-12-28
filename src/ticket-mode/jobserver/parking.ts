// @ts-check
/**
 * A lease whose run waits for a suite slot (HEY-506, `docs/adr/0038-a-run-gives-its-cores-back-while-it-waits-for-a-suite-slot.md`).
 *
 * A PARKED LEASE STAYS ON THE LEDGER with 0 jobs and 0 bytes booked, and remembers what it had, which is what it is given again. Only {@link Parking} keeps anything: who has each lease parked.
 */
import type { Reply, Waiter } from "./desk.types.ts";
import type { Lease, Ledger, ShareAnswer } from "./index.types.ts";
import { isWide } from "./ledger.ts";
import type { ParkedWords } from "./parking.types.ts";
import { PASSED_OVER_MS } from "./reservation.ts";

/** `lease` with nothing booked; one already parked is itself. A wide one that has grown remembers what it started with, so it does not wait for all it had (HEY-528). PURE. */
export function parkedLease(lease: Lease): Lease {
  if (lease.parked !== undefined) return lease;
  const kept = isWide(lease) ? Math.min(lease.jobs, lease.elastic!.startedJobs) : lease.jobs;
  return { ...lease, jobs: 0, memoryBytes: 0, parked: { jobs: kept, memoryBytes: lease.memoryBytes } };
}

/** Each parked lease of `ledger`, by its name and the cores it gave back. PURE. */
export const parkedIn = (ledger: Ledger): ParkedWords[] => ledger.filter((lease) => lease.parked !== undefined).map((lease) => ({ name: lease.name, jobs: lease.parked!.jobs }));

/** The line `atomaut budget` prints for the parked lease `name`, which gave back `jobs` cores. PURE. */
export const parkedWords = ({ name, jobs }: ParkedWords): string => `parked: ${name} gave back ${jobs} core${jobs === 1 ? "" : "s"} while it waits for a suite slot`;

/** What `share` answers the holder of a `parked` elastic lease: it keeps what it has. PURE. */
export const parkedShare = (parked: NonNullable<Lease["parked"]>): ShareAnswer => ({ ok: true, ...parked, reason: "its cores are given back while it waits for a suite slot: keep what you have" });

/**
 * The ask that books the parked `lease` again, asked at `now`, which `reply` is told of. It asks for exactly what the lease had, since the command was told those numbers, and counts as passed over for long since the
 * lease began, so cores are kept for it at once (ADR 0029). PURE.
 */
export function resumingWaiter(lease: Lease, reply: Reply, now: number): Waiter {
  const { id, pid, name, unit, at, service = null } = lease;
  const patience = { from: Math.min(at, now - PASSED_OVER_MS), shortMs: 0 };
  return { ask: { pid, name }, asker: { unit, pid }, reply, since: at, service, patience, resumes: { id, wanted: { ...lease.parked! } } };
}

/** Who has each lease parked. */
export class Parking {
  readonly #by = new Map<string, Set<object>>();

  /** `lease` as parked, as `by` asks. */
  park(lease: Lease, by: object): Lease {
    this.#by.set(lease.id, (this.#by.get(lease.id) ?? new Set()).add(by));
    return parkedLease(lease);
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

/** Book the lease of `ledger` that the resuming `waiter` asks for again, tell it, and answer the lease. */
export function bookResumed(waiter: Waiter, ledger: Ledger): Lease {
  const lease = bookedAgain(ledger.find((each) => each.id === waiter.resumes?.id)!);
  waiter.reply({ ok: true, lease });
  return lease;
}

/** `lease` with what it had booked again; one that is not parked is itself. PURE. */
export function bookedAgain(lease: Lease): Lease {
  const { parked, ...rest } = lease;
  return parked === undefined ? lease : { ...rest, ...parked };
}
