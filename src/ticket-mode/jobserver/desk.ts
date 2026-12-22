// @ts-check
/**
 * The jobserver's desk (HEY-143): it gives leases, keeps those who wait, and takes leases back. It touches no socket and no file, so it is driven by a test with a host it makes up.
 *
 * A LEASE TAKEN FROM A SERVICE OUTSIDE THE RUNS (HEY-249) records it, so what the service grows by is not counted beside what the lease still reserves.
 *
 * A LEASE TAKEN AS ELASTIC (HEY-291) is resized when its holder asks for its share (`elastic.ts`), and a restarted board, which holds no lease, takes it back on at that ask.
 *
 * A LEASE ENDS when it is released, when the connection that holds it closes, or when its holder is gone at a sweep. A DETACHED lease (`budget acquire`, whose process ends at once) is held by its run, and ends
 * with the run's last scope; a person's shell has no run, so one of theirs ends after {@link DETACHED_IDLE_MS} with no heartbeat.
 */
import { commandKey, expectedPeak, expectedPerJob, type Peaks } from "../host-pressure/peaks.ts";
import { type Asker, type Budget, budgetFor, BYTES_PER_GB, type Look, memoryRoom, neverFits, type Wanted, waitReason } from "./budget.ts";
import { CALM_BEFORE_GROWTH_MS, type ElasticLease, isElastic, owedJobs, shareNow, smallLeases, type SmallLease } from "./elastic.ts";
import { shortReason } from "./floor.ts";
import { holderBytes, type Lease, type Ledger, loansReturned, serviceBytes } from "./ledger.ts";

/** What is asked of the desk: by which process, for what name, and how much. What is left out is worked out as the lease is given. `single` is one process that asks for a total of memory (HEY-249): it holds one token, and its total is never cut. */
export type Ask = Readonly<{ pid: number; name: string; jobs?: number; memoryBytes?: number; scope?: string; wait?: boolean; detached?: boolean; single?: boolean; elastic?: boolean }>;

/** What the holder of an elastic lease asks (HEY-291): what it was given when it started, which a restarted board makes its lease from; the items still `running`; and the most it can use from now on (`jobs`). */
export type ShareAsk = Readonly<{ pid: number; name: string; scope?: string; at: number; startedJobs: number; most?: number; perJobBytes: number; running: number; jobs?: number }>;

export type ShareAnswer = Readonly<{ ok: true; jobs: number; memoryBytes: number; reason: string }> | Readonly<{ ok: false; reason: string }>;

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
  /** The service outside the runs whose memory the process `pid` grows, or null. */
  serviceOf: (pid: number) => string | null;
  isAlive: (pid: number) => boolean;
  now: () => number;
  newId: () => string;
}>;

/** How long a detached lease of a person's shell stands with no heartbeat. */
export const DETACHED_IDLE_MS = 3_600_000;

/** What a heavy command with no history is taken to need for each of its jobs. */
const BYTES_PER_JOB = BYTES_PER_GB;

/** What the lone job of an empty ledger is given of the `perJob` bytes it takes: the `memoryBytes` its budget has when that is less, though not under a gigabyte, so that it waits rather than start in none (HEY-249). PURE. */
const loneBytes = (perJob: number, { memoryBytes }: Budget): number => Math.min(perJob, Math.max(memoryBytes, BYTES_PER_GB));

type Waiter = Readonly<{ ask: Ask; asker: Asker; reply: Reply }>;

/** Whether an ask is for a lease whose holder asks again: one that says `elastic`, and is not `detached` or `single`, which have no process that could. PURE. */
const isElasticAsk = ({ elastic, detached, single }: Ask): boolean => elastic === true && detached !== true && single !== true;

/** `lease` with the most it can use from now on set by `jobs`, when named: never over the `--jobs` it asked for. PURE. */
function withMost(lease: ElasticLease, jobs: number | undefined): ElasticLease {
  return jobs === undefined ? lease : { ...lease, elastic: { ...lease.elastic, most: Math.min(jobs, lease.asked ?? jobs) } };
}

/** `lease` holding `jobs`, with their memory, and the most it has held. A lease that keeps its jobs keeps its memory. PURE. */
function resizedTo(lease: ElasticLease, jobs: number): ElasticLease {
  if (jobs === lease.jobs) return lease;
  return { ...lease, jobs, memoryBytes: Math.round(jobs * lease.elastic.perJobBytes), mostJobs: Math.max(lease.mostJobs ?? lease.jobs, jobs) };
}

export class Desk {
  readonly #seams: DeskSeams;
  readonly #beats = new Map<string, number>();
  #ledger: Lease[] = [];
  #waiters: Waiter[] = [];
  #calmSince: number | null = null;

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

  /** Resize the elastic lease of the process `ask` names to its share now, and give those who wait their turn. */
  share(ask: ShareAsk): ShareAnswer {
    const found = this.#ledger.find((lease) => lease.pid === ask.pid && lease.detached !== true) ?? this.#takenBackOn(ask);
    if (found === null) return { ok: false, reason: `no process ${ask.pid}` };
    if (!isElastic(found)) return { ok: false, reason: `the lease of process ${ask.pid} is fixed` };
    const lease = withMost(found, ask.jobs);
    this.#put(lease);
    const { jobs, reason } = shareNow({ lease, look: this.#look(), owed: this.#owed(), settled: this.#isSettled() });
    const resized = resizedTo(lease, Math.max(jobs, ask.running));
    this.#put(resized);
    this.#serve();
    return { ok: true, jobs, memoryBytes: resized.memoryBytes, reason };
  }

  /** The leases that hold far less than the host could give. */
  small(): SmallLease[] {
    return smallLeases({ look: this.#look(), settled: this.#isSettled(), now: this.#seams.now() });
  }

  /** Take back the leases whose holders are gone, note since when the host is calm, and give those who wait their turn. */
  sweep(): void {
    this.#noteCalm();
    this.#takeBack((lease) => this.#isLapsed(lease));
    this.#serve();
  }

  leases(): Ledger {
    return this.#ledger;
  }

  #look(): Look {
    return { ...this.#seams.look(), ledger: this.#ledger };
  }

  /** Note the time the host's calm began, or that it is over. */
  #noteCalm(): void {
    const { sample, state } = this.#seams.look();
    const calm = !("unavailable" in sample) && state?.state === "calm" && shortReason(sample) === null;
    this.#calmSince = calm ? (this.#calmSince ?? this.#seams.now()) : null;
  }

  /** Whether the host has been calm long enough for a lease to grow. */
  #isSettled(): boolean {
    return this.#calmSince !== null && this.#seams.now() - this.#calmSince >= CALM_BEFORE_GROWTH_MS;
  }

  /** The jobs owed to the asks that wait: none while the host is under pressure or its floor, when nothing is given. */
  #owed(): number {
    const look = this.#look();
    const { sample } = look;
    if ("unavailable" in sample || waitReason({ unit: null, pid: 0 }, { jobs: 0, memoryBytes: 0 }, look) !== null) return 0;
    const returned = { ...look, ledger: loansReturned(look.ledger) };
    return owedJobs(this.#waiters.map((waiter) => this.#wantedBy(waiter, returned)), { ...look, sample });
  }

  /** A lease made again for the elastic holder that `ask` names, which a restarted board holds none for, on the ledger; null when that process is gone. */
  #takenBackOn(ask: ShareAsk): Lease | null {
    if (!this.#seams.isAlive(ask.pid)) return null;
    const { pid, name, scope, most, startedJobs, perJobBytes, running } = ask;
    const unread = "unavailable" in this.#seams.look().sample;
    const jobs = Math.max(1, running, unread ? startedJobs : 0);
    const asker = { pid, unit: this.#seams.unitOf(pid) };
    const again = { pid, name, ...(scope === undefined ? {} : { scope }), ...(most === undefined ? {} : { jobs: most }) };
    const made = this.#leaseOf({ asker, ask: again }, { jobs, memoryBytes: Math.round(jobs * perJobBytes) });
    const lease = { ...made, at: ask.at, elastic: { startedJobs, perJobBytes, ...(most === undefined ? {} : { most }) } };
    this.#add(lease);
    return lease;
  }

  /** Put `lease` on the ledger. */
  #add(lease: Lease): void {
    this.#ledger = [...this.#ledger, lease];
    this.#beats.set(lease.id, this.#seams.now());
  }

  /** Put `lease` in the place of the one of its id. */
  #put(lease: Lease): void {
    this.#ledger = this.#ledger.map((each) => (each.id === lease.id ? lease : each));
  }

  /** Answer the new request of `waiter`: a lease, a refusal, or a place among those who wait. */
  #answer(waiter: Waiter): void {
    const { ask, asker, reply } = waiter;
    const wanted = this.#wantedBy(waiter);
    const never = neverFits(asker, { jobs: isElasticAsk(ask) ? 0 : (ask.jobs ?? 0), memoryBytes: ask.jobs === undefined || ask.memoryBytes === undefined ? (ask.memoryBytes ?? 0) : ask.memoryBytes / ask.jobs }, this.#look().sample);
    const reason = never ?? waitReason(asker, wanted, this.#look());
    if (reason === null) return this.#grant(waiter, wanted);
    if (never !== null || ask.wait !== true) return reply({ ok: false, reason });
    this.#waiters.push(waiter);
    reply({ ok: false, waiting: true, reason });
  }

  /** What `waiter` wants on `look`, the host now unless named: the jobs it declared, cut to the memory that is free, and the memory those jobs take (HEY-246). */
  #wantedBy(waiter: Waiter, look: Look = this.#look()): Wanted {
    const { ask } = waiter;
    if (ask.single === true && ask.memoryBytes !== undefined) return { jobs: 1, memoryBytes: ask.memoryBytes };
    const budget = budgetFor(waiter.asker, look);
    const free = Math.max(1, budget.jobs);
    const perJob = this.#perJob(ask, ask.jobs ?? free);
    const declared = isElasticAsk(ask) ? Math.min(ask.jobs ?? free, free) : (ask.jobs ?? free);
    if (ask.jobs === undefined && ask.memoryBytes !== undefined) return { jobs: this.#jobsInTotal(ask.name, ask.memoryBytes, declared), memoryBytes: ask.memoryBytes };
    const fits = Math.floor(this.#room(budget, look) / perJob);
    if (fits >= 1) return { jobs: Math.min(declared, fits), memoryBytes: Math.round(Math.min(declared, fits) * perJob) };
    return { jobs: 1, memoryBytes: Math.round(look.ledger.length === 0 ? loneBytes(perJob, budget) : perJob) };
  }

  /** What one job of `ask` takes, of the `declared` jobs: the larger of the memory it named for each of its jobs and what its command was measured to take for each, else a gigabyte. */
  #perJob(ask: Ask, declared: number): number {
    const named = ask.memoryBytes !== undefined && ask.jobs !== undefined ? ask.memoryBytes / ask.jobs : 0;
    return Math.max(named, this.#measured(ask.name, declared) ?? 0) || BYTES_PER_JOB;
  }

  /** What one job of the command `name` was measured to take, or null with no history: the newest peaks that say how many jobs made them, else the learnt total shared out over the `declared` jobs, which asks for the same total as before. */
  #measured(name: string, declared: number): number | null {
    const key = commandKey(name);
    return expectedPerJob(this.#seams.peaks(), key) ?? ((expectedPeak(this.#seams.peaks(), [key])?.memoryBytes ?? 0) / declared || null);
  }

  /** How many of the `declared` jobs a `total` of memory, named with no jobs, holds by the measured figure for each of the command `name`: all of them with no history, never under one. */
  #jobsInTotal(name: string, total: number, declared: number): number {
    const measured = this.#measured(name, declared);
    return measured === null ? declared : Math.max(1, Math.min(declared, Math.floor(total / measured)));
  }

  /** The memory that jobs may take together on `look`; for a host that cannot be read, what the `budget` estimates. */
  #room(budget: Budget, look: Look): number {
    const { sample } = look;
    return "unavailable" in sample ? budget.memoryBytes : Math.min(budget.memoryBytes, memoryRoom({ ...look, sample }));
  }

  /** Put the lease of `waiter`, for what is `wanted`, on the ledger, and tell it. */
  #grant(waiter: Waiter, wanted: Wanted): void {
    const made = this.#leaseOf(waiter, wanted);
    const lease = isElasticAsk(waiter.ask) ? { ...made, elastic: this.#elasticOf(waiter.ask, wanted) } : made;
    this.#add(lease);
    waiter.reply({ ok: true, lease });
  }

  /** What an elastic lease for `ask`, given `jobs` and `memoryBytes`, keeps: each of its jobs takes what the grant used for one, or its share of a total named with no jobs. */
  #elasticOf(ask: Ask, { jobs, memoryBytes }: Wanted): NonNullable<Lease["elastic"]> {
    const isTotal = ask.jobs === undefined && ask.memoryBytes !== undefined;
    const perJobBytes = isTotal ? memoryBytes / jobs : this.#perJob(ask, ask.jobs ?? jobs);
    return { startedJobs: jobs, perJobBytes, ...(ask.jobs === undefined ? {} : { most: ask.jobs }) };
  }

  /** The lease that gives the `ask` of its `asker` what is `wanted`. */
  #leaseOf({ ask, asker }: Pick<Waiter, "ask" | "asker">, wanted: Wanted): Lease {
    const service = asker.unit === null ? this.#seams.serviceOf(ask.pid) : null;
    const lease = { id: this.#seams.newId(), unit: asker.unit, name: ask.name, ...wanted, pid: ask.pid, at: this.#seams.now(), baselineBytes: this.#usedNow(asker.unit, service), ...(service === null ? {} : { service }) };
    const named = { ...lease, ...(ask.jobs === undefined ? {} : { asked: ask.jobs }), ...(ask.single === true ? { single: true as const } : {}) };
    const scoped = ask.scope === undefined ? named : { ...named, scope: ask.scope };
    return ask.detached === true ? { ...scoped, detached: true } : scoped;
  }

  /** What the holder of a new lease uses now: its `service`'s memory, else the scopes of its run `unit`. */
  #usedNow(unit: string | null, service: string | null): number {
    const { sample } = this.#seams.look();
    if ("unavailable" in sample) return 0;
    return service === null ? holderBytes(this.#ledger, sample, unit) : serviceBytes(sample, service);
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
