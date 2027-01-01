// @ts-check
/**
 * The asks that wait at the desk, and why each must.
 *
 * AN ASK THAT HAS WAITED LONG MAY START ON FEWER JOBS, AND CORES ARE KEPT FOR ONE THAT STILL DOES NOT FIT (HEY-306, `reservation.ts`), so smaller asks that come later do not hold it off for ever. None are kept for one short of memory (HEY-552). A wait for memory is said on the board's log as it starts and as it ends (HEY-615, `memory-wait-log.ts`).
 */
import { heldToGrowBack, neededBytes } from "../booking/ledger.ts";
import { waitReason } from "../budget.ts";
import type { DeskSeams, Judging, Pending, Reservation, Waiter } from "../desk.types.ts";
import type { Wanted } from "../index.types.ts";
import type { Asks } from "../waiting/gives-way.types.ts";
import { MemoryWaitLog } from "../waiting/memory-wait-log.ts";
import type { WaitEnding } from "../waiting/memory-wait-log.types.ts";
import { underLeastOn, wantedNow } from "./desk-sizing.ts";
import { canStart, heldBackFor, isShortOfMemoryFor, reservationOf } from "./desk-turns.ts";
import type { LeaseBook } from "./lease-book.ts";

/** Why an ask that nothing holds back is still listed: it fits, and is given at the next look. */
export const NEXT_LOOK = "waits for the next look at the host";

export class Queue {
  readonly #seams: DeskSeams;
  readonly #book: LeaseBook;
  readonly #memoryWaits: MemoryWaitLog;
  /** What the turns are judged by. */
  readonly judging: Judging = { look: () => this.#book.look(), now: () => this.#seams.now(), peaks: () => this.#seams.peaks(), runs: () => this.#seams.look().runs, waiters: () => this.#waiters, ledger: () => this.#book.leases(), asks: (asking) => this.asks(asking) };
  #waiters: Waiter[] = [];

  /** A queue with nobody in it, beside the leases of `book`, that reads through `seams`. */
  constructor(seams: DeskSeams, book: LeaseBook) {
    this.#seams = seams;
    this.#book = book;
    this.#memoryWaits = new MemoryWaitLog(seams);
  }

  /** Those who wait, in the order they are kept. */
  waiters(): readonly Waiter[] {
    return this.#waiters;
  }

  /** Whether `waiter` still waits. */
  holds(waiter: Waiter): boolean {
    return this.#waiters.includes(waiter);
  }

  /** Put `waiter` behind those who wait. */
  join(waiter: Waiter): void {
    this.#waiters.push(waiter);
  }

  /** Put `waiter` before those who wait. */
  joinFirst(waiter: Waiter): void {
    this.#waiters = [waiter, ...this.#waiters];
  }

  /** How `waiter` is taken from those who wait. */
  withdrawal(waiter: Waiter): Pending {
    return { withdraw: () => this.leave(waiter, "given up") };
  }

  /** Take `waiter` from those who wait, its wait for memory ended as `ending` says. */
  leave(waiter: Waiter, ending: WaitEnding): void {
    this.#waiters = this.#waiters.filter((each) => each !== waiter);
    this.#memoryWaits.ended(waiter, ending);
  }

  /** Say each wait for memory among the asks that wait, that has not been said. */
  noteMemoryWaits(): void {
    for (const waiter of this.#waiters) {
      const wanted = () => wantedNow(this.judging, waiter);
      this.#memoryWaits.looked({ waiter, shortage: () => this.shortage(waiter, wanted()), isShort: () => isShortOfMemoryFor(this.judging, waiter), neededBytes: () => neededBytes(wanted(), heldToGrowBack(this.#book.leases())), look: () => this.#book.look() });
    }
  }

  /** The asks that wait, the leases, and who is filled: with `asking`, an ask that is being answered, among them. */
  asks(asking?: Waiter): Asks {
    const waiters = asking === undefined || this.#waiters.includes(asking) ? this.#waiters : [...this.#waiters, asking];
    return { waiters, ledger: this.#book.leases(), isFilled: this.#seams.isFilled, canStart: (waiter) => canStart(this.judging, waiter) };
  }

  /** Why the host cannot give `waiter` what is `wanted` now, or null when it can. */
  shortage(waiter: Waiter, wanted: Wanted): string | null {
    const look = this.#book.look();
    return waitReason(waiter.asker, wanted, look) ?? underLeastOn(this.judging, waiter, look);
  }

  /** Why `waiter`, which the host has room for, must leave the cores to another ask, or null. */
  heldBack(waiter: Waiter): string | null {
    return heldBackFor(this.judging, waiter);
  }

  /** The reservation that stands now, with `asking` among the asks. */
  reservation(asking?: Waiter): Reservation | null {
    return reservationOf(this.judging, asking);
  }
}
