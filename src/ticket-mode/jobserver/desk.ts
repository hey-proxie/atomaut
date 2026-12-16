// @ts-check
/**
 * The jobserver's desk (HEY-143): it gives leases, keeps those who wait, and takes leases back. It touches no socket and no file, so it is driven by a test with a host it makes up.
 *
 * A LEASE ENDS when it is released, when the connection that holds it closes, or when its holder is gone at a sweep. A DETACHED lease (`budget acquire`, whose process ends at once) is held by its run, and ends
 * with the run's last scope; a person's shell has no run, so one of theirs ends after {@link DETACHED_IDLE_MS} with no heartbeat.
 */
import { commandKey, expectedPeak, type Peaks } from "../host-pressure/peaks.ts";
import { type Asker, type Budget, budgetFor, BYTES_PER_GB, type Look, neverFits, type Wanted, waitReason } from "./budget.ts";
import { holderBytes, type Lease, type Ledger } from "./ledger.ts";

/** What is asked of the desk: by which process, for what name, and how much. What is left out is worked out as the lease is given. */
export type Ask = Readonly<{ pid: number; name: string; jobs?: number; memoryBytes?: number; scope?: string; wait?: boolean; detached?: boolean }>;

/** A lease, or why there is none. `waiting` is said once, and the lease follows when it fits. */
export type Answer = Readonly<{ ok: true; lease: Lease }> | Readonly<{ ok: false; reason: string; waiting?: true }>;

export type Reply = (answer: Answer) => void;

/** A request that waits: withdrawn by `withdraw`. */
export type Pending = Readonly<{ withdraw: () => void }>;

/** What the desk reads: the host as last looked at, the live runs, the learnt peaks, which run a process is in, and whether it lives. */
export type DeskSeams = Readonly<{
  look: () => Omit<Look, "ledger">;
  peaks: () => Peaks;
  unitOf: (pid: number) => string | null;
  isAlive: (pid: number) => boolean;
  now: () => number;
  newId: () => string;
}>;

/** How long a detached lease of a person's shell stands with no heartbeat. */
export const DETACHED_IDLE_MS = 3_600_000;

/** What a heavy command with no history is taken to need for each of its jobs. */
const BYTES_PER_JOB = BYTES_PER_GB;

type Waiter = Readonly<{ ask: Ask; asker: Asker; reply: Reply }>;

export class Desk {
  readonly #seams: DeskSeams;
  readonly #beats = new Map<string, number>();
  #ledger: Lease[] = [];
  #waiters: Waiter[] = [];

  /** A desk that reads through `seams`. */
  constructor(seams: DeskSeams) {
    this.#seams = seams;
  }

  /** What the process `pid` may use now; a person's session, which names none, gives null. */
  budget(pid: number | null): Budget {
    const asker = pid === null ? { unit: null, pid: 0 } : { unit: this.#seams.unitOf(pid), pid };
    return budgetFor(asker, this.#look());
  }

  /** Give `ask` its lease, refuse it, or keep it until it fits; `reply` is told which. */
  acquire(ask: Ask, reply: Reply): Pending {
    const waiter: Waiter = { ask, reply, asker: { unit: this.#seams.unitOf(ask.pid), pid: ask.pid } };
    this.#answer(waiter);
    return { withdraw: () => { this.#waiters = this.#waiters.filter((each) => each !== waiter); } };
  }

  /** Take back the lease `id`, and give those who wait their turn. False when there is none. */
  release(id: string): boolean {
    const taken = this.#takeBack((lease) => lease.id === id);
    if (taken) this.#serve();
    return taken;
  }

  /** Say the holder of the lease `id` is still there. False when there is no such lease. */
  heartbeat(id: string): boolean {
    const stands = this.#ledger.some((lease) => lease.id === id);
    if (stands) this.#beats.set(id, this.#seams.now());
    return stands;
  }

  /** Take back the leases whose holders are gone, and give those who wait their turn. */
  sweep(): void {
    this.#takeBack((lease) => this.#isLapsed(lease));
    this.#serve();
  }

  leases(): Ledger {
    return this.#ledger;
  }

  #look(): Look {
    return { ...this.#seams.look(), ledger: this.#ledger };
  }

  /** Answer the new request of `waiter`: a lease, a refusal, or a place among those who wait. */
  #answer(waiter: Waiter): void {
    const { ask, asker, reply } = waiter;
    const wanted = this.#wantedBy(waiter);
    const never = neverFits(asker, { jobs: ask.jobs ?? 0, memoryBytes: ask.memoryBytes ?? 0 }, this.#look().sample);
    const reason = never ?? waitReason(asker, wanted, this.#look());
    if (reason === null) return this.#grant(waiter, wanted);
    if (never !== null || ask.wait !== true) return reply({ ok: false, reason });
    this.#waiters.push(waiter);
    reply({ ok: false, waiting: true, reason });
  }

  /** What `waiter` wants now: what it named, else the jobs of its budget and the memory {@link #unnamedMemory} gives. */
  #wantedBy(waiter: Waiter): Wanted {
    const budget = budgetFor(waiter.asker, this.#look());
    const jobs = waiter.ask.jobs ?? Math.max(1, budget.jobs);
    return { jobs, memoryBytes: waiter.ask.memoryBytes ?? this.#unnamedMemory(waiter.ask, jobs, budget) };
  }

  /**
   * The memory for the `ask` that named none, for `jobs`, on the `budget` of its caller: its command's learnt peak, else a gigabyte for each job it asked, or for each of the budget's as far as its memory goes. While nobody
   * holds a lease it is cut to the budget's memory, since waiting for more could then never end.
   */
  #unnamedMemory(ask: Ask, jobs: number, budget: Budget): number {
    const learnt = expectedPeak(this.#seams.peaks(), [commandKey(ask.name)])?.memoryBytes;
    const perJob = jobs * BYTES_PER_JOB;
    const needed = learnt ?? (ask.jobs === undefined ? Math.min(perJob, budget.memoryBytes) : perJob);
    return this.#ledger.length === 0 ? Math.min(needed, budget.memoryBytes) : needed;
  }

  /** Put the lease of `waiter`, for what is `wanted`, on the ledger, and tell it. */
  #grant(waiter: Waiter, wanted: Wanted): void {
    const lease = this.#leaseOf(waiter, wanted);
    this.#ledger = [...this.#ledger, lease];
    this.#beats.set(lease.id, lease.at);
    waiter.reply({ ok: true, lease });
  }

  /** The lease that gives the `ask` of its `asker` what is `wanted`. */
  #leaseOf({ ask, asker }: Waiter, wanted: Wanted): Lease {
    const { sample } = this.#seams.look();
    const baselineBytes = "unavailable" in sample ? 0 : holderBytes(this.#ledger, sample, asker.unit);
    const lease = { id: this.#seams.newId(), unit: asker.unit, name: ask.name, ...wanted, pid: ask.pid, at: this.#seams.now(), baselineBytes };
    const scoped = ask.scope === undefined ? lease : { ...lease, scope: ask.scope };
    return ask.detached === true ? { ...scoped, detached: true } : scoped;
  }

  /** Take back the leases `isGone` picks. Returns whether any was taken. */
  #takeBack(isGone: (lease: Lease) => boolean): boolean {
    const released = this.#ledger.filter(isGone);
    if (released.length === 0) return false;
    this.#ledger = this.#ledger.filter((lease) => !released.includes(lease));
    for (const { id } of released) this.#beats.delete(id);
    return true;
  }

  /** Give each waiter whose request now fits its lease, in the order they asked: one that does not fit is passed over. */
  #serve(): void {
    for (const waiter of [...this.#waiters]) this.#serveOne(waiter);
  }

  /** Give `waiter` its lease when it now fits. */
  #serveOne(waiter: Waiter): void {
    const wanted = this.#wantedBy(waiter);
    if (waitReason(waiter.asker, wanted, this.#look()) !== null) return;
    this.#waiters = this.#waiters.filter((each) => each !== waiter);
    this.#grant(waiter, wanted);
  }

  /** Whether the holder of `lease` is gone. */
  #isLapsed(lease: Lease): boolean {
    if (lease.detached !== true) return !this.#seams.isAlive(lease.pid);
    if (lease.unit === null) return this.#seams.now() - (this.#beats.get(lease.id) ?? lease.at) >= DETACHED_IDLE_MS;
    const { sample } = this.#seams.look();
    return !("unavailable" in sample) && !sample.scopes.some((scope) => scope.unit === lease.unit);
  }
}
