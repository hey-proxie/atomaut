// @ts-check
/**
 * The desk's leases and when each holder was last heard of: the one place the ledger is changed.
 *
 * A LEASE ENDS when it is released, when the connection that holds it closes, or when its holder is gone at a sweep. A DETACHED lease (`budget acquire`, whose process ends at once) is held by its run, and ends
 * with the run's last scope; a person's shell has no run, so one of theirs ends after `DETACHED_IDLE_MS` (`desk-lapsed.ts`) with no heartbeat.
 */
import { runCores } from "../booking/run-cores.ts";
import type { DeskSeams, LeaseTest } from "../desk.types.ts";
import type { Lease, Look } from "../index.types.ts";
import type { Maker } from "./desk-leases.types.ts";
import type { LeaseEnded } from "./lease-book.types.ts";

export class LeaseBook {
  readonly #seams: DeskSeams;
  readonly #ended: LeaseEnded;
  readonly #beats = new Map<string, number>();
  #ledger: Lease[] = [];

  /** A book with no lease, that reads through `seams` and tells `ended` the id of each lease taken back. */
  constructor(seams: DeskSeams, ended: LeaseEnded) {
    this.#seams = seams;
    this.#ended = ended;
  }

  /** The leases that stand now. */
  leases(): Lease[] {
    return this.#ledger;
  }

  /** The host as last looked at, with the leases and the cores the live runs hold beside them (HEY-446). */
  look(): Look {
    const { sample, state, runs } = this.#seams.look();
    return { sample, state, ledger: this.#ledger, runCores: runCores(this.#ledger, sample, runs) };
  }

  /** The lease the process `pid` holds by its own connection. */
  heldBy(pid: number): Lease | undefined {
    return this.#ledger.find((lease) => lease.pid === pid && lease.detached !== true);
  }

  /** What a lease is made from now. */
  maker(): Maker {
    return { seams: this.#seams, ledger: this.#ledger };
  }

  /** Say the holder of the lease `id` is still there. False when there is no such lease. */
  heartbeat(id: string): boolean {
    const stands = this.#ledger.some((lease) => lease.id === id);
    if (stands) this.#beats.set(id, this.#seams.now());
    return stands;
  }

  /** When the holder of `lease` was last heard of. */
  lastBeat(lease: Lease): number {
    return this.#beats.get(lease.id) ?? lease.at;
  }

  /** Put `lease` on the ledger. */
  add(lease: Lease): void {
    this.#ledger = [...this.#ledger, lease.givesBack === true ? { ...lease, stepAt: this.#seams.now() } : lease];
    this.#beats.set(lease.id, this.#seams.now()); this.#seams.changed?.();
  }

  /** Put `lease` in the place of the one of its id. */
  put(lease: Lease): void {
    this.#ledger = this.#ledger.map((each) => (each.id === lease.id ? lease : each)); this.#seams.changed?.();
  }

  /** Take `ledger` for the leases as a sweep leaves them, which tells nobody of a change. */
  swept(ledger: Lease[]): void {
    this.#ledger = ledger;
  }

  /** Take back the leases `isGone` picks. Returns whether any was taken. */
  takeBack(isGone: LeaseTest): boolean {
    const released = this.#ledger.filter(isGone);
    if (released.length === 0) return false;
    this.#ledger = this.#ledger.filter((lease) => !released.includes(lease)); this.#seams.changed?.();
    for (const { id } of released) this.#forget(id);
    return true;
  }

  /** Keep nothing of the lease `id`, which has ended. */
  #forget(id: string): void {
    this.#beats.delete(id);
    this.#ended(id);
  }
}
