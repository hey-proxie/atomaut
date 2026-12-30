// @ts-check
/**
 * The leases that book nothing for a while, and the suites that run under a lease.
 *
 * A LEASE WHOSE RUN WAITS TO START ITS SUITE IS PARKED (HEY-506, `parking.ts`): it books nothing until `resume`, which goes first and asks for what it had, of which it takes the cores that are free unless it must come back whole (`resumed-lease.ts`, HEY-576).
 *
 * A SUITE'S ASK (HEY-552, `suite-asks.ts`) takes its least cores on a host under no pressure, the first asked first. A lease not asked for as a suite's is parked and booked again as one (`suite`).
 */
import type { Pending, Reply, SuiteCall, Waiter } from "../desk.types.ts";
import type { Lease } from "../index.types.ts";
import { isParked, resumingWaiter } from "../waiting/parking.ts";
import { askedSince, besideWaiter, leaseLeast, suiteWaiter } from "../waiting/suite-asks.ts";
import { wantedNow } from "./desk-sizing.ts";
import { answered, isStartingAtOnce, RunningSuites } from "./desk-suites.ts";
import type { ParkedParts } from "./parked.types.ts";
import { NEXT_LOOK } from "./queue.ts";

export class Parked {
  readonly #parts: ParkedParts;
  readonly #suites = new RunningSuites();

  /** The parked leases and running suites of the desk with these `parts`. */
  constructor(parts: ParkedParts) {
    this.#parts = parts;
  }

  /** Give back what the lease of the process `pid` has booked, as `by` asks, and give those who wait their turn. False when it holds none. */
  park(pid: number, by: object): boolean {
    const { book, parking, admission } = this.#parts;
    const lease = book.heldBy(pid);
    if (lease === undefined) return false;
    book.put(parking.park(lease, by));
    admission.serve();
    return true;
  }

  /** `by` is gone, and any suite it started with it: book the lease of `pid` again, with no admission, when nobody else has it parked. */
  unpark(pid: number, by: object): void {
    const { book, parking } = this.#parts;
    const lease = book.heldBy(pid);
    if (lease === undefined) return;
    this.#suites.ended(lease.id, by);
    book.put(parking.unpark(lease, by));
  }

  /**
   * Tell `reply` when a suite may start under the lease of the process `pid` of `call`: at once when the lease is a suite's and the host is calm. Else the lease is parked and waits its turn among the suites, but one with a
   * suite already running under it, which only waits for the host.
   */
  suite(call: SuiteCall, reply: Reply): Pending {
    const { book } = this.#parts;
    const lease = book.heldBy(call.pid);
    if (lease === undefined) return answered(reply, { ok: false, reason: `no lease of process ${call.pid}` });
    const started = this.#suites.noting(lease.id, call.by, reply);
    if (isStartingAtOnce(lease, book.look())) return answered(started, { ok: true, lease });
    return this.#queueSuite(this.#suiteAsk(lease, started, call), reply);
  }

  /** Put `waiter`, a suite's, among those who wait, and tell `reply` why when it must. */
  #queueSuite(waiter: Waiter, reply: Reply): Pending {
    const { queue, admission } = this.#parts;
    queue.join(waiter);
    admission.serve();
    if (queue.holds(waiter)) reply({ ok: false, waiting: true, reason: queue.shortage(waiter, wantedNow(queue.judging, waiter)) ?? queue.heldBack(waiter) ?? NEXT_LOOK });
    return queue.withdrawal(waiter);
  }

  /** The ask that waits for the suite that `by` runs, first asked at `askedAt`, under `lease`, which is parked unless another suite runs under it; `reply` is told. */
  #suiteAsk(lease: Lease, reply: Reply, { by, askedAt = this.#parts.seams.now() }: SuiteCall): Waiter {
    const { seams, book, parking } = this.#parts;
    const since = askedSince({ suite: true, askedAt }, seams.now());
    if (this.#suites.isRunning(lease.id)) return besideWaiter(lease, reply, since);
    const parked = parking.park(lease, by);
    book.put(parked);
    const { sample } = book.look();
    return suiteWaiter(parked, reply, { since, sample, peaks: seams.peaks() });
  }

  /** Book again what the parked lease of the process `pid` had, and tell `reply`: at once when it fits, else first among those who wait, with cores kept for it. */
  resume(pid: number, reply: Reply): Pending {
    const { seams, book, queue, admission } = this.#parts;
    const lease = book.heldBy(pid);
    if (lease === undefined || !isParked(lease)) return answered(reply, lease === undefined ? { ok: false, reason: `no lease of process ${pid}` } : { ok: true, lease });
    const waiter = resumingWaiter(lease, reply, { now: seams.now(), least: leaseLeast(lease, book.look().sample) });
    queue.joinFirst(waiter);
    admission.serveOne(waiter);
    queue.noteMemoryWaits();
    if (queue.holds(waiter)) reply({ ok: false, waiting: true, reason: queue.shortage(waiter, wantedNow(queue.judging, waiter)) ?? NEXT_LOOK });
    return queue.withdrawal(waiter);
  }

  /** Keep nothing of the lease `id`, which has ended. */
  forget(id: string): void {
    this.#parts.parking.forget(id);
    this.#suites.forget(id);
  }
}
