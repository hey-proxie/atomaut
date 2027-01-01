// @ts-check
/**
 * The jobserver's desk (HEY-143): it gives leases, keeps those who wait, and takes leases back. It touches no socket and no file, so it is driven by a test with a host it makes up. It serves the asks of tickets the board queued itself last (HEY-523, `gives-way.ts`).
 *
 * Its parts are in `desk/`: the leases (`lease-book.ts`), those who wait (`queue.ts`) and their list (`waiting-list.ts`), who is given a lease (`admission.ts`), parked leases and suites (`parked.ts`), and the leases whose size changes (`shares.ts`).
 *
 * A SHARE WHOSE HOLDER LOST ITS CONNECTION, or never had one, IS PUT ON THE LEDGER BY `hold` with no admission check (HEY-339, ADR 0030): the command already runs. The leases may then add up to more than the cores, and nothing more is leased until enough of them end.
 *
 * A COMMAND STOPPED FOR MEMORY RAISES ITS FIGURE (HEY-467): `stopped` records its cap as a peak, since the looks may have seen far less of one that grew fast, and the run's log says it was stopped.
 */
import { leaseMemory } from "./booking/lease-memory.ts";
import type { LeaseMemory } from "./booking/lease-memory.types.ts";
import { holderOf } from "./booking/ledger.ts";
import { runCores } from "./booking/run-cores.ts";
import { budgetFor, gigabytes } from "./budget.ts";
import type { DeskSeams, LeaseFigure, Pending, Reply, SuiteCall, Waiter } from "./desk.types.ts";
import { Admission } from "./desk/admission.ts";
import { isLapsed } from "./desk/desk-lapsed.ts";
import { heldLease } from "./desk/desk-leases.ts";
import { mostKept } from "./desk/desk-sizing.ts";
import { noteStop } from "./desk/desk-stop.ts";
import { asOneProcess } from "./desk/desk-whole.ts";
import { LeaseBook } from "./desk/lease-book.ts";
import { Parked } from "./desk/parked.ts";
import { Queue } from "./desk/queue.ts";
import { Shares } from "./desk/shares.ts";
import { waitingList } from "./desk/waiting-list.ts";
import type { Ask, Budget, Held, HoldAnswer, HoldAsk, Ledger, ShareAnswer, ShareAsk, SmallLease, StoppedAnswer, StoppedAsk, WaitingAsk } from "./index.types.ts";
import { keptFor } from "./resizing/called-back.ts";
import type { GivingBack } from "./resizing/called-back.types.ts";
import { heldBackLeases } from "./resizing/held-back.ts";
import type { HeldBack } from "./resizing/held-back.types.ts";
import { watchedUse } from "./resizing/idle-cores.ts";
import { lentOut, startingLent } from "./resizing/loans.ts";
import { returnedMemory } from "./resizing/memory-return.ts";
import { Parking } from "./waiting/parking.ts";
import { askedSince, asSuite } from "./waiting/suite-asks.ts";

export class Desk {
  readonly #seams: DeskSeams;
  readonly #book: LeaseBook;
  readonly #queue: Queue;
  readonly #admission: Admission;
  readonly #parked: Parked;
  readonly #shares: Shares;

  /** A desk that reads through `seams`. */
  constructor(seams: DeskSeams) {
    this.#seams = seams;
    this.#book = new LeaseBook(seams, (id) => this.#parked.forget(id));
    this.#queue = new Queue(seams, this.#book);
    const parts = { seams, book: this.#book, queue: this.#queue, parking: new Parking() };
    this.#admission = new Admission(parts);
    this.#parked = new Parked({ ...parts, admission: this.#admission });
    this.#shares = new Shares({ ...parts, serve: () => this.serve() });
  }

  /** What the process `pid` may use now; a person's session, which names none, gives null. */
  budget(pid: number | null): Budget {
    const asker = pid === null ? { unit: null, pid: 0 } : { unit: this.#seams.unitOf(pid), pid };
    return budgetFor(asker, this.#book.look());
  }

  /** What the leases and the live runs hold now. */
  held(): Held {
    const { sample, runs } = this.#seams.look();
    const ledger = this.#book.leases();
    const sum = (figure: LeaseFigure): number => ledger.reduce((all, lease) => all + figure(lease), 0);
    return { jobs: sum((lease) => lease.jobs), memoryBytes: sum((lease) => lease.memoryBytes), runs, runCores: runCores(ledger, sample, runs) };
  }

  /** Give the ask of `request` its lease, refuse it, or keep it until it fits; `reply` is told which. Those who already wait have their turn first. */
  acquire(request: Ask, reply: Reply): Pending {
    this.serve();
    const ask = asSuite(asOneProcess(request), this.#book.look().sample);
    const unit = this.#seams.unitOf(ask.pid);
    const since = askedSince(ask, this.#seams.now());
    const waiter: Waiter = { ask, reply, asker: { unit, pid: ask.pid, ...((ask.single === true) && { single: true as const }) }, since, service: unit === null ? this.#seams.serviceOf(ask.pid) : null, patience: { from: since } };
    this.#admission.answer(waiter);
    return this.#queue.withdrawal(waiter);
  }

  /** The asks that wait, in the order they asked. */
  waiting(): WaitingAsk[] {
    return waitingList({ queue: this.#queue, book: this.#book, now: () => this.#seams.now() });
  }

  /** Give each waiter whose request now fits its lease, as {@link Admission.serve} says. */
  serve(): void {
    this.#admission.serve();
  }

  /** Take back the lease `id`, and give those who wait their turn. False when there is none. */
  release(id: string): boolean {
    const taken = this.#book.takeBack((lease) => lease.id === id);
    if (taken) this.serve();
    return taken;
  }

  /** Give back what the lease of the process `pid` has booked, as `by` asks: see {@link Parked.park}. */
  park(pid: number, by: object): boolean {
    return this.#parked.park(pid, by);
  }

  /** `by` is gone: see {@link Parked.unpark} for the lease of `pid`. */
  unpark(pid: number, by: object): void {
    this.#parked.unpark(pid, by);
  }

  /** Tell `reply` when a suite may start under the lease that `call` names: see {@link Parked.suite}. */
  suite(call: SuiteCall, reply: Reply): Pending {
    return this.#parked.suite(call, reply);
  }

  /** Book again what the parked lease of the process `pid` had, and tell `reply`: see {@link Parked.resume}. */
  resume(pid: number, reply: Reply): Pending {
    return this.#parked.resume(pid, reply);
  }

  /** Say the holder of the lease `id` is still there. False when there is no such lease. */
  heartbeat(id: string): boolean {
    return this.#book.heartbeat(id);
  }

  /** Leave the lease of the process `pid`, inside which a break check runs, the cores it keeps from now on: see {@link keptFor}. How many those are, or null when it is none that gives. */
  keepCores(pid: number): number | null {
    const found = this.#book.heldBy(pid);
    const { sample, runs } = this.#seams.look();
    const kept = found === undefined ? null : keptFor(found, mostKept(sample, runs, found.unit));
    if (kept === null) return null;
    this.#book.put(kept);
    return kept.jobs;
  }

  /** Resize the elastic lease of the process `ask` names to its share now, and give those who wait their turn. */
  share(ask: ShareAsk): ShareAnswer {
    return this.#shares.share(ask);
  }

  /** The leases that give cores back to those who wait. */
  givingBack(): GivingBack[] {
    return this.#shares.givingBack();
  }

  /** How many rounds on open pull requests the call-back serves now (HEY-528). */
  calledRounds(): number {
    return this.#shares.calledRounds();
  }

  /** The leases that hold far less than the host could give. */
  small(): SmallLease[] {
    return this.#shares.small();
  }

  /** Learn that the command of the process `pid` was stopped at the cap (`capBytes`) of its `scope`, say so on its run's log, and answer what its next run will be allowed. */
  stopped({ pid, scope, capBytes }: StoppedAsk): StoppedAnswer {
    const lease = this.#book.leases().find((each) => each.pid === pid && each.scope === scope);
    if (lease === undefined) return { ok: false, reason: `no lease of process ${pid}` };
    return noteStop(this.#seams, lease, capBytes);
  }

  /** Put what `ask` says its process has on the ledger, or answer the lease that process already has: an elastic one that `share` took back on. */
  hold(ask: HoldAsk): HoldAnswer {
    if (!this.#seams.isAlive(ask.pid)) return { ok: false, reason: `no process ${ask.pid}` };
    const found = this.#book.heldBy(ask.pid);
    if (found !== undefined) return { ok: true, lease: found };
    const has = heldLease(this.#book.maker(), ask);
    const lease = startingLent(has, this.#seams.now());
    this.#book.add(lease);
    const since = ask.estimated === undefined ? "held before the board restarted" : `started on a local estimate: ${ask.estimated}`;
    this.#seams.log(`jobserver: took on ${lease.name} (${holderOf(lease)}): ${has.jobs} jobs, ${gigabytes(lease.memoryBytes)} since ${new Date(lease.at).toISOString()}, ${since}`);
    return { ok: true, lease };
  }

  /** What each lease that is not parked has booked and uses (HEY-560). */
  leaseMemory(): LeaseMemory[] {
    return leaseMemory(this.#book.leases(), this.#seams.look().sample);
  }

  /** The leases that their CPU quota held back lately. */
  heldBack(): HeldBack[] {
    const { sample } = this.#seams.look();
    return "unavailable" in sample ? [] : heldBackLeases(this.#book.leases(), sample.scopes);
  }

  /** Take back the leases whose holders are gone, note since when the host is calm, and give those who wait their turn. */
  sweep(): void {
    this.#shares.noteCalm();
    this.#book.takeBack((lease) => isLapsed(this.#seams, lease, this.#book.lastBeat(lease)));
    this.#book.swept(returnedMemory({ look: this.#book.look(), now: this.#seams.now() }));
    this.#book.swept(watchedUse({ ...this.#book.look(), now: this.#seams.now(), log: this.#seams.log }));
    this.#shares.resizeWide();
    this.#book.swept(lentOut({ ...this.#book.look(), now: this.#seams.now(), log: this.#seams.log }));
    this.serve();
  }

  leases(): Ledger {
    return this.#book.leases();
  }
}
