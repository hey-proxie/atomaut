// @ts-check
/**
 * The jobserver's desk (HEY-143): it gives leases, keeps those who wait, and takes leases back. It touches no socket and no file, so it is driven by a test with a host it makes up.
 *
 * A LEASE TAKEN FROM A SERVICE OUTSIDE THE RUNS (HEY-249) records it, so what the service grows by is not counted beside what the lease still reserves.
 *
 * AN ASK THAT HAS WAITED LONG MAY START ON FEWER JOBS, AND CORES ARE KEPT FOR ONE THAT STILL DOES NOT FIT (HEY-306, `reservation.ts`), so smaller asks that come later do not hold it off for ever.
 *
 * A LEASE TAKEN AS ELASTIC (HEY-291) is resized when its holder asks for its share (`elastic.ts`), and a restarted board, which holds no lease, takes it back on at that ask.
 *
 * A SHARE WHOSE HOLDER LOST ITS CONNECTION, or never had one, IS PUT ON THE LEDGER BY `hold` with no admission check (HEY-339, ADR 0030): the command already runs. The leases may then add up to more than the cores, and
 * nothing more is leased until enough of them end.
 *
 * A LEASE ENDS when it is released, when the connection that holds it closes, or when its holder is gone at a sweep. A DETACHED lease (`budget acquire`, whose process ends at once) is held by its run, and ends
 * with the run's last scope; a person's shell has no run, so one of theirs ends after {@link DETACHED_IDLE_MS} with no heartbeat.
 */
import { commandKey, expectedPeak, expectedPerJob, type Peaks } from "../host-pressure/peaks.ts";
import { type Asker, type Budget, budgetFor, BYTES_PER_GB, gigabytes, type Look, memoryRoom, neverFits, shortOfMemory, tokensFor, type Wanted, waitReason } from "./budget.ts";
import { CALM_BEFORE_GROWTH_MS, isElastic, owedJobs, resizedTo, shareNow, smallLeases, type SmallLease, withMost } from "./elastic.ts";
import { shortReason } from "./floor.ts";
import { type Elastic, holderBytes, holderOf, type Lease, type Ledger, loansReturned, serviceBytes } from "./ledger.ts";
import { isShortOfCpu, type QueueWords, queueWords, waitingReason } from "./queue-words.ts";
import { capacityOf, isOneJob, leastOf, MEMORY_KEPT_MS, PASSED_OVER_MS, roomPast } from "./reservation.ts";
import { keptWords, type WaitingAsk } from "./waiting.ts";

/** What is asked of the desk: by which process, for what name, and how much. What is left out is worked out as the lease is given. `single` is one process that asks for a total of memory (HEY-249): it holds one token, and its total is never cut. `minJobs` is the fewest of its `jobs` it may start with (HEY-306). */
export type Ask = Readonly<{ pid: number; name: string; jobs?: number; minJobs?: number; memoryBytes?: number; scope?: string; wait?: boolean; detached?: boolean; single?: boolean; elastic?: boolean }>;

/** What the holder of an elastic lease asks (HEY-291): what it was given when it started, which a restarted board makes its lease from; the items still `running`; and the most it can use from now on (`jobs`). */
export type ShareAsk = Readonly<{ pid: number; name: string; scope?: string; at: number; startedJobs: number; most?: number; perJobBytes: number; running: number; jobs?: number }>;

/** What the holder of a share that no connection holds tells the board (HEY-339): what it really has, since when (`at`), and, for one that started on a local estimate, why (`estimated`). */
export type HoldAsk = Readonly<{ pid: number; name: string; scope?: string; jobs: number; memoryBytes: number; at: number; asked?: number; single?: boolean; elastic?: Elastic; baselineBytes?: number; estimated?: string }>;

export type HoldAnswer = Readonly<{ ok: true; lease: Lease }> | Readonly<{ ok: false; reason: string }>;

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
  log: (line: string) => void;
}>;

/** How long a detached lease of a person's shell stands with no heartbeat. */
export const DETACHED_IDLE_MS = 3_600_000;

/** What a heavy command with no history is taken to need for each of its jobs. */
const BYTES_PER_JOB = BYTES_PER_GB;

/** What the lone job of an empty ledger is given of the `perJob` bytes it takes: the `memoryBytes` its budget has when that is less, though not under a gigabyte, so that it waits rather than start in none (HEY-249). PURE. */
const loneBytes = (perJob: number, { memoryBytes }: Budget): number => Math.min(perJob, Math.max(memoryBytes, BYTES_PER_GB));

/** When an ask that waits last began to be passed over (`from`), how long cores have been kept for it while it was short of memory (`shortMs`), and when it was last seen so (`shortAt`). */
type Patience = { from: number; shortMs: number; shortAt?: number };

/** Why an ask that nothing holds back is still listed: it fits, and is given at the next look. */
const NEXT_LOOK = "waits for the next look at the host";

/** What marks a lease given past the cores kept for another. */
const PASSED = { passed: true } as const;

/** An ask that waits, or is being answered: when it asked (`since`), and the service it is of when it is in no run. */
type Waiter = Readonly<{ ask: Ask; asker: Asker; reply: Reply; since: number; service: string | null; patience: Patience }>;

/** The ask cores are kept for, and how many leases of one job may be held past it. */
type Reservation = Readonly<{ waiter: Waiter; room: number }>;

/** Whether an ask is for a lease whose holder asks again: one that says `elastic`, and is not `detached` or `single`, which have no process that could. PURE. */
const isElasticAsk = ({ elastic, detached, single }: Ask): boolean => elastic === true && detached !== true && single !== true;

/** The least `ask` could ever be given, which decides whether the host could give it at all: the `--min-jobs` it named, else its jobs, and the memory it named for each of them. An elastic ask starts on what is free. PURE. */
function narrowest(ask: Ask): Wanted {
  const { jobs, minJobs, memoryBytes } = ask;
  if (jobs === undefined) return { jobs: 0, memoryBytes: memoryBytes ?? 0 };
  return { jobs: isElasticAsk(ask) ? 0 : (minJobs ?? jobs), memoryBytes: ((memoryBytes ?? 0) / jobs) * (minJobs ?? 1) };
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

  /** Give `ask` its lease, refuse it, or keep it until it fits; `reply` is told which. Those who already wait have their turn first. */
  acquire(ask: Ask, reply: Reply): Pending {
    this.serve();
    const unit = this.#seams.unitOf(ask.pid);
    const since = this.#seams.now();
    const waiter: Waiter = { ask, reply, asker: { unit, pid: ask.pid, ...(ask.single === true ? { single: true as const } : {}) }, since, service: unit === null ? this.#seams.serviceOf(ask.pid) : null, patience: { from: since, shortMs: 0 } };
    this.#answer(waiter);
    return { withdraw: () => { this.#waiters = this.#waiters.filter((each) => each !== waiter); } };
  }

  /** The asks that wait, in the order they asked. */
  waiting(): WaitingAsk[] {
    const kept = this.#reservation()?.waiter;
    return this.#waiters.map((waiter) => this.#waitingAsk(waiter, kept));
  }

  /** Take back the lease `id`, and give those who wait their turn. False when there is none. */
  release(id: string): boolean {
    const taken = this.#takeBack((lease) => lease.id === id);
    if (taken) this.serve();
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
    const found = this.#elasticHolderOf(ask);
    if (found === null) return { ok: false, reason: `no process ${ask.pid}` };
    if (!isElastic(found)) return { ok: false, reason: `the lease of process ${ask.pid} is fixed` };
    const lease = withMost(found, ask.jobs);
    this.#put(lease);
    const { jobs, reason } = shareNow({ lease, look: this.#look(), owed: this.#owed(), settled: this.#isSettled(), kept: this.#reservation() !== null });
    const resized = resizedTo(lease, Math.max(jobs, ask.running));
    this.#put(resized);
    this.serve();
    return { ok: true, jobs, memoryBytes: resized.memoryBytes, reason };
  }

  /** Put what `ask` says its process has on the ledger, or answer the lease that process already has: an elastic one that `share` took back on. */
  hold(ask: HoldAsk): HoldAnswer {
    if (!this.#seams.isAlive(ask.pid)) return { ok: false, reason: `no process ${ask.pid}` };
    const found = this.#ledger.find((lease) => lease.pid === ask.pid && lease.detached !== true);
    if (found !== undefined) return { ok: true, lease: found };
    const lease = this.#heldLease(ask);
    this.#add(lease);
    const since = ask.estimated === undefined ? "held before the board restarted" : `started on a local estimate: ${ask.estimated}`;
    this.#seams.log(`jobserver: took on ${lease.name} (${holderOf(lease)}): ${lease.jobs} jobs, ${gigabytes(lease.memoryBytes)} since ${new Date(lease.at).toISOString()}, ${since}`);
    return { ok: true, lease };
  }

  /** The lease for what `ask` says its process has. */
  #heldLease(ask: HoldAsk): Lease {
    const { pid, name, scope, jobs, memoryBytes, at, asked, single, elastic, baselineBytes } = ask;
    const asker = { pid, unit: this.#seams.unitOf(pid) };
    const has = { pid, name, ...(scope === undefined ? {} : { scope }), ...(asked === undefined ? {} : { jobs: asked }), ...(single === true ? { single } : {}) };
    const made = this.#leaseOf({ asker, ask: has }, { jobs, memoryBytes });
    return { ...made, at, ...(baselineBytes === undefined ? {} : { baselineBytes }), ...(elastic === undefined ? {} : { elastic, recalled: true as const }) };
  }

  /** The lease of the process `ask` names, corrected or made again when the board does not know it as it is; null when that process is gone. */
  #elasticHolderOf(ask: ShareAsk): Lease | null {
    const held = this.#ledger.find((lease) => lease.pid === ask.pid && lease.detached !== true);
    return held === undefined ? this.#takenBackOn(ask) : this.#corrected(held, ask);
  }

  /** The leases that hold far less than the host could give. */
  small(): SmallLease[] {
    return smallLeases({ look: this.#look(), settled: this.#isSettled(), now: this.#seams.now() });
  }

  /** Take back the leases whose holders are gone, note since when the host is calm, and give those who wait their turn. */
  sweep(): void {
    this.#noteCalm();
    this.#takeBack((lease) => this.#isLapsed(lease));
    this.serve();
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
    if ("unavailable" in sample || look.state?.state === "pressure" || shortReason(sample) !== null) return 0;
    const returned = { ...look, ledger: loansReturned(look.ledger) };
    return owedJobs(this.#waiters.map((waiter) => this.#owedTo(waiter, returned)), { ...look, sample });
  }

  /** What `waiter` is owed of the cores lent, on `look`: its jobs, or the fewer it would start with. */
  #owedTo(waiter: Waiter, look: Look): Wanted {
    const sized = this.#sizedBy(waiter, look);
    const least = this.#leastOf(waiter);
    return least === null || least >= sized.jobs ? sized : { jobs: least, memoryBytes: Math.round((sized.memoryBytes / sized.jobs) * least) };
  }

  /** A lease made again for the elastic holder that `ask` names, which a restarted board holds none for, on the ledger; null when that process is gone. */
  #takenBackOn(ask: ShareAsk): Lease | null {
    if (!this.#seams.isAlive(ask.pid)) return null;
    const lease = this.#madeAgain(ask);
    this.#add(lease);
    return lease;
  }

  /** The lease `held` as `ask` says it is: one that `hold` put back knows only what it started with, so it is made again from what its holder runs now. */
  #corrected(held: Lease, ask: ShareAsk): Lease {
    return held.recalled === true ? { ...this.#madeAgain(ask), id: held.id, baselineBytes: held.baselineBytes } : held;
  }

  /** The elastic lease that `ask` names, made from what its holder says. */
  #madeAgain(ask: ShareAsk): Lease {
    const { pid, name, scope, most, startedJobs, perJobBytes, running } = ask;
    const unread = "unavailable" in this.#seams.look().sample;
    const jobs = Math.max(1, running, unread ? startedJobs : 0);
    const asker = { pid, unit: this.#seams.unitOf(pid) };
    const again = { pid, name, ...(scope === undefined ? {} : { scope }), ...(most === undefined ? {} : { jobs: most }) };
    const made = this.#leaseOf({ asker, ask: again }, { jobs, memoryBytes: Math.round(jobs * perJobBytes) });
    return { ...made, at: ask.at, elastic: { startedJobs, perJobBytes, ...(most === undefined ? {} : { most }) } };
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
    const never = neverFits(asker, narrowest(ask), this.#look().sample);
    const reason = never ?? this.#shortage(waiter, wanted) ?? this.#heldBack(waiter);
    if (reason === null) return this.#grant(waiter, wanted, this.#reservation() === null ? {} : PASSED);
    if (never !== null || ask.wait !== true) return reply({ ok: false, reason });
    this.#waiters.push(waiter);
    reply({ ok: false, waiting: true, reason: waitingReason(reason, this.#queueWords(waiter)) });
  }

  /** What would let `waiter` start on the host now, or null when the cores it needs are there. A host that gives no jobs at all, as under pressure, says nothing of how many memory holds. */
  #queueWords(waiter: Waiter): QueueWords | null {
    const { ask, asker } = waiter;
    const look = this.#look();
    const memory = budgetFor(asker, look).jobs === 0 ? {} : { memoryJobs: this.#sizedBy(waiter, look).jobs };
    return queueWords(asker, { ...ask, elastic: isElasticAsk(ask), ...memory }, look);
  }

  /** The fewest jobs a waiter may start with now, by its `ask` and `since` when it has waited, or null when it names no count to cut. */
  #leastOf({ ask, since }: Waiter): number | null {
    return leastOf({ ...ask, elastic: isElasticAsk(ask) }, this.#seams.now() - since);
  }

  /** What `waiter` would be given on the host now: what it is sized at, cut to the free cores when they are at least the fewest it may start with (HEY-306). */
  #wantedBy(waiter: Waiter): Wanted {
    const look = this.#look();
    const sized = this.#sizedBy(waiter, look);
    const least = this.#leastOf(waiter);
    const { sample } = look;
    if (least === null || "unavailable" in sample) return sized;
    const free = tokensFor(waiter.asker, { ...look, sample });
    if (sized.jobs <= free || free < least) return sized;
    return { jobs: free, memoryBytes: Math.round((sized.memoryBytes / sized.jobs) * free), coreCut: true };
  }

  /** What `waiter` asks for on `look`: the jobs it declared, cut to the memory that is free, and the memory those jobs take (HEY-246). */
  #sizedBy(waiter: Waiter, look: Look): Wanted {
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

  /** Why the host cannot give `waiter` what is `wanted` now, or null when it can. */
  #shortage(waiter: Waiter, wanted: Wanted): string | null {
    return waitReason(waiter.asker, wanted, this.#look()) ?? this.#underLeast(waiter);
  }

  /** Why `waiter` is short of memory for the `--min-jobs` it named, which bounds the cut made by memory, or null. */
  #underLeast(waiter: Waiter): string | null {
    const { ask } = waiter;
    const look = this.#look();
    if (ask.minJobs === undefined || ask.jobs === undefined || "unavailable" in look.sample) return null;
    const perJob = this.#perJob(ask, ask.jobs);
    const room = this.#room(budgetFor(waiter.asker, look), look);
    const needed = Math.min(ask.minJobs, ask.jobs) * perJob;
    return needed <= room ? null : `waits for memory: needs about ${gigabytes(needed)}, ${gigabytes(room)} free`;
  }

  /** The reservation that stands now: that of the first ask which has been passed over for long and could be satisfied once leases end. One that already fits has it until it is given its lease, so no younger one is kept cores before it. */
  #reservation(): Reservation | null {
    for (const waiter of this.#waiters) {
      const kept = this.#reservationFor(waiter);
      if (kept !== null) return kept;
    }
    return null;
  }

  /** The reservation `waiter` would have, or null when it has waited too little or could not be satisfied by leases that end. */
  #reservationFor(waiter: Waiter): Reservation | null {
    if (this.#seams.now() - waiter.patience.from < PASSED_OVER_MS) return null;
    const least = this.#leastOf(waiter) ?? 1;
    const capacity = capacityOf(waiter.asker, this.#look(), this.#waiters.map((each) => each.asker));
    if (least > capacity) return null;
    return { waiter, room: roomPast(capacity, least) };
  }

  /** Why `waiter`, which the host has room for, must leave the cores to the ask they are kept for, or null. */
  #heldBack(waiter: Waiter): string | null {
    const kept = this.#reservation();
    if (kept === null || kept.waiter === waiter) return null;
    if (isOneJob(waiter.ask) && this.#ledger.filter((lease) => lease.passed === true).length < kept.room) return null;
    return keptWords(this.#namedAsk(kept.waiter));
  }

  /** `waiter` as the list names it, when cores are `kept` for the ask named so, if any. */
  #waitingAsk(waiter: Waiter, kept: Waiter | undefined): WaitingAsk {
    const least = this.#leastOf(waiter);
    const short = this.#shortage(waiter, this.#wantedBy(waiter));
    const free = this.#freeWhenShort(waiter, short);
    const words = this.#queueWords(waiter);
    return {
      ...this.#namedAsk(waiter), ...(least === null || least === waiter.ask.jobs ? {} : { least }), reason: short ?? this.#heldBack(waiter) ?? NEXT_LOOK,
      ...(free === null ? {} : { freeJobs: free }), ...(waiter === kept ? { reserved: true as const } : {}),
      ...(words === null || words.stuck === null ? {} : { cannotStart: words.sentence }),
    };
  }

  /** Who a waiter is by its `asker` and `service`, what its `ask` named, and how long ago it asked, by `since`. */
  #namedAsk({ ask, asker, since, service }: Waiter): Omit<WaitingAsk, "reason"> {
    const { name, jobs, memoryBytes } = ask;
    return { name, unit: asker.unit, ...(service === null ? {} : { service }), ...(jobs === undefined ? {} : { jobs }), ...(memoryBytes === undefined ? {} : { memoryBytes }), since, waitedMs: this.#seams.now() - since };
  }

  /** The free cores when they are why `waiter` waits, as `short` says, else null. */
  #freeWhenShort(waiter: Waiter, short: string | null): number | null {
    const look = this.#look();
    const { sample } = look;
    if ("unavailable" in sample || short === null || !isShortOfCpu(short)) return null;
    return tokensFor(waiter.asker, { ...look, sample });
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

  /** Put the lease of `waiter`, for what is `wanted`, on the ledger with its `mark`, and tell it. */
  #grant(waiter: Waiter, wanted: Wanted, mark: Pick<Lease, "passed">): void {
    const made = { ...this.#leaseOf(waiter, wanted), ...mark };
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

  /** Give each waiter whose request now fits its lease, in the order they asked. One that does not fit is passed over, until cores are kept for it. Also called after requests are withdrawn, since cores may have been kept for one of them. */
  serve(): void {
    this.#lapseForMemory();
    for (const waiter of [...this.#waiters]) this.#serveOne(waiter);
  }

  /** Give `waiter` its lease when it now fits and no cores it would take are kept for another. */
  #serveOne(waiter: Waiter): void {
    const wanted = this.#wantedBy(waiter);
    if (this.#shortage(waiter, wanted) !== null || this.#heldBack(waiter) !== null) return;
    const kept = this.#reservation();
    this.#waiters = this.#waiters.filter((each) => each !== waiter);
    this.#grant(waiter, wanted, kept === null || kept.waiter === waiter ? {} : PASSED);
  }

  /** Take the reservation from an ask that has been short of memory for {@link MEMORY_KEPT_MS} in all while it had it: it is passed over anew from now. */
  #lapseForMemory(): void {
    const kept = this.#reservation()?.waiter;
    for (const waiter of this.#waiters) if (waiter !== kept) delete waiter.patience.shortAt;
    if (kept === undefined) return;
    if (!this.#isShortOfMemory(kept)) return void delete kept.patience.shortAt;
    this.#countShortage(kept.patience);
  }

  /** Add to `patience` the time since its ask was last seen short of memory, and start its wait anew once that makes {@link MEMORY_KEPT_MS}. */
  #countShortage(patience: Patience): void {
    const now = this.#seams.now();
    const shortMs = patience.shortMs + now - (patience.shortAt ?? now);
    Object.assign(patience, shortMs < MEMORY_KEPT_MS ? { shortMs, shortAt: now } : { from: now, shortMs: 0, shortAt: undefined });
  }

  /** Whether `waiter` is short of memory for what it would be given now. */
  #isShortOfMemory(waiter: Waiter): boolean {
    const look = this.#look();
    const { sample } = look;
    if ("unavailable" in sample) return false;
    return shortOfMemory(this.#wantedBy(waiter), { ...look, sample }) !== null || this.#underLeast(waiter) !== null;
  }

  /** Whether the holder of `lease` is gone. */
  #isLapsed(lease: Lease): boolean {
    if (lease.detached !== true) return !this.#seams.isAlive(lease.pid);
    if (lease.unit === null) return this.#seams.now() - (this.#beats.get(lease.id) ?? lease.at) >= DETACHED_IDLE_MS;
    const { sample } = this.#seams.look();
    return !("unavailable" in sample) && !sample.scopes.some((scope) => scope.unit === lease.unit);
  }
}
