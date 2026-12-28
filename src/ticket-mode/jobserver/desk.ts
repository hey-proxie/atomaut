// @ts-check
/**
 * The jobserver's desk (HEY-143): it gives leases, keeps those who wait, and takes leases back. It touches no socket and no file, so it is driven by a test with a host it makes up.
 *
 * A LEASE TAKEN FROM A SERVICE OUTSIDE THE RUNS (HEY-249) records it, so what the service grows by is not counted beside what the lease still reserves.
 *
 * AN ASK THAT HAS WAITED LONG MAY START ON FEWER JOBS, AND CORES ARE KEPT FOR ONE THAT STILL DOES NOT FIT (HEY-306, `reservation.ts`), so smaller asks that come later do not hold it off for ever.
 *
 * A LEASE WHOSE RUN WAITS FOR A SUITE SLOT IS PARKED (HEY-506, `parking.ts`): it books nothing until `resume`, which asks for exactly what it had and goes first.
 *
 * A LEASE TAKEN AS ELASTIC (HEY-291) is resized when its holder asks for its share (`elastic.ts`), and a restarted board, which holds no lease, takes it back on at that ask.
 *
 * MEMORY A COMMAND DID NOT NAME GOES BACK WHILE IT RUNS (HEY-525, `memory-return.ts`): each sweep brings such a booking towards what the command uses, before those who wait have their turn.
 *
 * A SHARE WHOSE HOLDER LOST ITS CONNECTION, or never had one, IS PUT ON THE LEDGER BY `hold` with no admission check (HEY-339, ADR 0030): the command already runs. The leases may then add up to more than the cores, and
 * nothing more is leased until enough of them end.
 *
 * A COMMAND STOPPED FOR MEMORY RAISES ITS FIGURE (HEY-467): `stopped` records its cap as a peak, since the looks may have seen far less of one that grew fast, and the run's log says it was stopped.
 *
 * A LEASE ENDS when it is released, when the connection that holds it closes, or when its holder is gone at a sweep. A DETACHED lease (`budget acquire`, whose process ends at once) is held by its run, and ends
 * with the run's last scope; a person's shell has no run, so one of theirs ends after `DETACHED_IDLE_MS` (`desk-lapsed.ts`) with no heartbeat.
 */
import { asOneProcess, loneBytes, narrowest, wholeCommand } from "./desk-whole.ts";
import { noteStop } from "./desk-stop.ts";
import { isLapsed } from "./desk-lapsed.ts";
import { allowedPerJob, bookedAt, bookedBytes, cutTo, elasticOf, isElasticAsk, mostThatFit, totalFor } from "./booking.ts";
import { budgetFor, gigabytes, isShortOfMemoryWords, memoryRoom, neverFits, shortOfMemory, tokensFor, waitReason } from "./budget.ts";
import type { Budget, Look, Wanted } from "./index.types.ts";
import type { ElasticLease } from "./elastic.types.ts";
import { CALM_BEFORE_GROWTH_MS, isElastic, owedJobs, resizedTo, shareNow, smallLeases, withMost } from "./elastic.ts";
import type { SmallLease } from "./index.types.ts";
import { shortReason } from "./floor.ts";
import { heldBackLeases } from "./held-back.ts";
import type { HeldBack } from "./held-back.types.ts";
import { holderOf, loansReturned, usedNow } from "./ledger.ts";
import type { Lease, Ledger } from "./index.types.ts";
import { isShortOfCpu, queueWords, waitingReason } from "./queue-words.ts";
import type { QueueWords } from "./index.types.ts";
import { runCores } from "./run-cores.ts";
import { capacityOf, isOneJob, leastOf, MEMORY_KEPT_MS, PASSED_OVER_MS, roomPast } from "./reservation.ts";
import { keptWords } from "./waiting.ts";
import { givingBack, returnedMemory, unusedBookings } from "./memory-return.ts";
import { answeredAsSettled, bookResumed, parkedShare, Parking, resumingWaiter } from "./parking.ts";
import type { WaitingAsk } from "./index.types.ts";
import type { DeskSeams, LeaseFigure, LeaseTest } from "./desk.types.ts";
import type { Held, Ask, ShareAsk, HoldAsk, HoldAnswer, ShareAnswer, StoppedAsk, StoppedAnswer } from "./index.types.ts";
import type { Reply, Pending, Patience, Waiter, Reservation } from "./desk.types.ts";

/** Why an ask that nothing holds back is still listed: it fits, and is given at the next look. */
const NEXT_LOOK = "waits for the next look at the host";

/** What marks a lease given past the cores kept for another. */
const PASSED = { passed: true } as const;

export class Desk {
  readonly #seams: DeskSeams;
  readonly #beats = new Map<string, number>();
  readonly #parking = new Parking();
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

  /** What the leases and the live runs hold now. */
  held(): Held {
    const { sample, runs } = this.#seams.look();
    const sum = (figure: LeaseFigure): number => this.#ledger.reduce((all, lease) => all + figure(lease), 0);
    return { jobs: sum((lease) => lease.jobs), memoryBytes: sum((lease) => lease.memoryBytes), runs, runCores: runCores(this.#ledger, sample, runs) };
  }

  /** Give the ask of `request` its lease, refuse it, or keep it until it fits; `reply` is told which. Those who already wait have their turn first. */
  acquire(request: Ask, reply: Reply): Pending {
    this.serve();
    const ask = asOneProcess(request);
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

  /** Give back what the lease of the process `pid` has booked, as `by` asks, and give those who wait their turn. False when it holds none. */
  park(pid: number, by: object): boolean {
    const lease = this.#heldBy(pid);
    if (lease === undefined) return false;
    this.#put(this.#parking.park(lease, by));
    this.serve();
    return true;
  }

  /** `by` is gone: book the lease of `pid` again, with no admission, when nobody else has it parked. */
  unpark(pid: number, by: object): void {
    const lease = this.#heldBy(pid);
    if (lease !== undefined) this.#put(this.#parking.unpark(lease, by));
  }

  /** Book again what the parked lease of the process `pid` had, and tell `reply`: at once when it fits, else first among those who wait, with cores kept for it. */
  resume(pid: number, reply: Reply): Pending {
    const lease = this.#heldBy(pid);
    if (lease?.parked === undefined) {
      reply(lease === undefined ? { ok: false, reason: `no lease of process ${pid}` } : { ok: true, lease });
      return { withdraw: () => {} };
    }
    const waiter = resumingWaiter(lease, reply, this.#seams.now());
    this.#waiters = [waiter, ...this.#waiters];
    this.#serveOne(waiter);
    if (this.#waiters.includes(waiter)) reply({ ok: false, waiting: true, reason: this.#shortage(waiter, this.#wantedBy(waiter)) ?? NEXT_LOOK });
    return { withdraw: () => { this.#waiters = this.#waiters.filter((each) => each !== waiter); } };
  }

  /** The lease the process `pid` holds by its own connection. */
  #heldBy(pid: number): Lease | undefined {
    return this.#ledger.find((lease) => lease.pid === pid && lease.detached !== true);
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
    return found.parked === undefined ? this.#resizedShare(found, ask) : parkedShare(found.parked);
  }

  /** Resize the lease `found`, whose holder asks `ask`, to its share now. */
  #resizedShare(found: ElasticLease, ask: ShareAsk): ShareAnswer {
    const lease = withMost(found, ask.jobs);
    this.#put(lease);
    const { jobs, reason } = shareNow({ lease, look: this.#look(), owed: this.#owed(), settled: this.#isSettled(), kept: this.#reservation() !== null });
    const resized = resizedTo(lease, Math.max(jobs, ask.running));
    // Jobs it never held before have yet to take their memory, so its minute starts anew.
    const grew = (resized.mostJobs ?? resized.jobs) > (lease.mostJobs ?? lease.jobs);
    this.#put(grew && resized.givesBack === true ? { ...resized, stepAt: this.#seams.now() } : resized);
    this.serve();
    // The holder raises its cap by this figure, so a booking that gave memory back answers what it is allowed.
    const memoryBytes = resized.givesBack === true ? (resized.allowedBytes ?? resized.memoryBytes) : resized.memoryBytes;
    return { ok: true, jobs, memoryBytes, reason };
  }

  /** Learn that the command of the process `pid` was stopped at the cap (`capBytes`) of its `scope`, say so on its run's log, and answer what its next run will be allowed. */
  stopped({ pid, scope, capBytes }: StoppedAsk): StoppedAnswer {
    const lease = this.#ledger.find((each) => each.pid === pid && each.scope === scope);
    if (lease === undefined) return { ok: false, reason: `no lease of process ${pid}` };
    return noteStop(this.#seams, lease, capBytes);
  }

  /** Put what `ask` says its process has on the ledger, or answer the lease that process already has: an elastic one that `share` took back on. */
  hold(ask: HoldAsk): HoldAnswer {
    if (!this.#seams.isAlive(ask.pid)) return { ok: false, reason: `no process ${ask.pid}` };
    const found = this.#heldBy(ask.pid);
    if (found !== undefined) return { ok: true, lease: found };
    const lease = this.#heldLease(ask);
    this.#add(lease);
    const since = ask.estimated === undefined ? "held before the board restarted" : `started on a local estimate: ${ask.estimated}`;
    this.#seams.log(`jobserver: took on ${lease.name} (${holderOf(lease)}): ${lease.jobs} jobs, ${gigabytes(lease.memoryBytes)} since ${new Date(lease.at).toISOString()}, ${since}`);
    return { ok: true, lease };
  }

  /** The lease for what `ask` says its process has. */
  #heldLease(ask: HoldAsk): Lease {
    const { pid, name, command, scope, jobs, memoryBytes, allowedBytes, at, asked, single, elastic, baselineBytes } = ask;
    const asker = { pid, unit: this.#seams.unitOf(pid) };
    const has = { pid, name, ...(command === undefined ? {} : { command }), ...(scope === undefined ? {} : { scope }), ...(asked === undefined ? {} : { jobs: asked }), ...(single === true ? { single } : {}) };
    const made = this.#leaseOf({ asker, ask: has }, { jobs, memoryBytes, ...(allowedBytes === undefined ? {} : { allowedBytes }) });
    return { ...made, at, ...(ask.givesBack === true ? { givesBack: true as const } : {}), ...(baselineBytes === undefined ? {} : { baselineBytes }), ...(elastic === undefined ? {} : { elastic, recalled: true as const }) };
  }

  /** The lease of the process `ask` names, corrected or made again when the board does not know it as it is; null when that process is gone. */
  #elasticHolderOf(ask: ShareAsk): Lease | null {
    const held = this.#heldBy(ask.pid);
    return held === undefined ? this.#takenBackOn(ask) : this.#corrected(held, ask);
  }

  /** The leases that hold far less than the host could give. */
  small(): SmallLease[] {
    return smallLeases({ look: this.#look(), settled: this.#isSettled(), now: this.#seams.now(), owed: this.#owed(), kept: this.#reservation() !== null });
  }

  /** The leases that their CPU quota held back lately. */
  heldBack(): HeldBack[] {
    const { sample } = this.#seams.look();
    return "unavailable" in sample ? [] : heldBackLeases(this.#ledger, sample.scopes);
  }

  /** Take back the leases whose holders are gone, note since when the host is calm, and give those who wait their turn. */
  sweep(): void {
    this.#noteCalm();
    this.#takeBack((lease) => isLapsed(this.#seams, lease, this.#beats.get(lease.id) ?? lease.at));
    this.#returnMemory();
    this.serve();
  }

  /** Bring the bookings of the commands that named no memory towards what they use, on a host that can be read. */
  #returnMemory(): void {
    const look = this.#look();
    const { sample } = look;
    if (!("unavailable" in sample)) this.#ledger = [...returnedMemory({ look: { ...look, sample }, now: this.#seams.now() })];
  }

  leases(): Ledger {
    return this.#ledger;
  }

  /** The host as last looked at, with the leases and the cores the live runs hold beside them (HEY-446). */
  #look(): Look {
    const { sample, state, runs } = this.#seams.look();
    return { sample, state, ledger: this.#ledger, runCores: runCores(this.#ledger, sample, runs) };
  }

  /** Note the time the host's calm began, or that it is over. */
  #noteCalm(): void {
    const { sample, state } = this.#seams.look();
    const isCalm = !("unavailable" in sample) && state?.state === "calm" && shortReason(sample) === null;
    this.#calmSince = isCalm ? (this.#calmSince ?? this.#seams.now()) : null;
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
    return least === null || least >= sized.jobs ? sized : cutTo(this.#seams.peaks(), waiter.ask, { jobs: least, basis: sized.jobs });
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
    if (held.recalled !== true) return held;
    const { id, baselineBytes, givesBack, peakBytes, stepAt } = held;
    return { ...this.#madeAgain(ask), id, baselineBytes, ...(givesBack === undefined ? {} : { givesBack }), ...(peakBytes === undefined ? {} : { peakBytes }), ...(stepAt === undefined ? {} : { stepAt }) };
  }

  /** The elastic lease that `ask` names, made from what its holder says. */
  #madeAgain(ask: ShareAsk): Lease {
    const { pid, name, command, scope, most, startedJobs, perJobBytes, allowedPerJobBytes, running } = ask;
    const isUnread = "unavailable" in this.#seams.look().sample;
    const jobs = Math.max(1, running, isUnread ? startedJobs : 0);
    const asker = { pid, unit: this.#seams.unitOf(pid) };
    const again = { pid, name, ...(command === undefined ? {} : { command }), ...(scope === undefined ? {} : { scope }), ...(most === undefined ? {} : { jobs: most }) };
    const allowed = allowedPerJobBytes === undefined ? {} : { allowedPerJobBytes };
    const made = this.#leaseOf({ asker, ask: again }, { jobs, ...bookedAt(jobs * (allowedPerJobBytes ?? perJobBytes), jobs * perJobBytes) });
    return { ...made, at: ask.at, elastic: { startedJobs, perJobBytes, ...allowed, ...(most === undefined ? {} : { most }) } };
  }

  /** Put `lease` on the ledger. */
  #add(lease: Lease): void {
    this.#ledger = [...this.#ledger, lease.givesBack === true ? { ...lease, stepAt: this.#seams.now() } : lease];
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
    return { ...cutTo(this.#seams.peaks(), waiter.ask, { jobs: free, basis: sized.jobs }), coreCut: true };
  }

  /** What `waiter` asks for on `look`: the jobs it declared, cut to those whose booking fits the memory that is free, and the memory those jobs take (HEY-246). */
  #sizedBy(waiter: Waiter, look: Look): Wanted {
    return waiter.resumes?.wanted ?? this.#sizedByAsk(waiter, look);
  }

  /** {@link Desk.#sizedBy} of a `waiter` that asks anew, on `look`. */
  #sizedByAsk(waiter: Waiter, look: Look): Wanted {
    const { ask } = waiter;
    const budget = budgetFor(waiter.asker, look);
    const [peaks, room] = [this.#seams.peaks(), this.#room(budget, look)];
    const whole = wholeCommand(ask, { peaks, budget, look, room });
    if (whole !== null) return whole;
    const free = Math.max(1, budget.jobs);
    const declared = isElasticAsk(ask) ? Math.min(ask.jobs ?? free, free) : (ask.jobs ?? free);
    if (ask.jobs === undefined && ask.memoryBytes !== undefined) return totalFor(peaks, ask, { total: ask.memoryBytes, declared });
    const fits = mostThatFit(declared, (jobs) => bookedBytes(peaks, ask, { jobs, basis: free }) <= room);
    return fits >= 1 ? cutTo(peaks, ask, { jobs: fits, basis: free }) : this.#oneThatDoesNotFit(ask, budget, look.ledger);
  }

  /** The one job of `ask` that the room does not hold: on an empty `ledger` it is given no more than its `budget` has, so that it waits rather than start in none. */
  #oneThatDoesNotFit(ask: Ask, budget: Budget, ledger: Ledger): Wanted {
    const cap = (bytes: number): number => (ledger.length === 0 ? loneBytes(bytes, budget) : bytes);
    const peaks = this.#seams.peaks();
    const basis = Math.max(1, budget.jobs);
    return { jobs: 1, ...bookedAt(cap(allowedPerJob(peaks, ask, basis)), cap(bookedBytes(peaks, ask, { jobs: 1, basis }))) };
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
    const room = this.#room(budgetFor(waiter.asker, look), look);
    const needed = bookedBytes(this.#seams.peaks(), ask, { jobs: Math.min(ask.minJobs, ask.jobs), basis: ask.jobs });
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
    const least = waiter.resumes?.wanted.jobs ?? this.#leastOf(waiter) ?? 1;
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
      ...this.#unusedWhenShort(short),
    };
  }

  /** Who holds memory it does not use, when memory is why an ask waits, as `short` says. */
  #unusedWhenShort(short: string | null): Pick<WaitingAsk, "unused"> {
    const unused = short !== null && isShortOfMemoryWords(short) ? unusedBookings(this.#ledger) : [];
    return unused.length === 0 ? {} : { unused };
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
    if (short === null || "unavailable" in sample || !isShortOfCpu(short)) return null;
    return tokensFor(waiter.asker, { ...look, sample });
  }

  /** The memory that jobs may take together on `look`; for a host that cannot be read, what the `budget` estimates. */
  #room(budget: Budget, look: Look): number {
    const { sample } = look;
    return "unavailable" in sample ? budget.memoryBytes : Math.min(budget.memoryBytes, memoryRoom({ ...look, sample }));
  }

  /** Put the lease of `waiter`, for what is `wanted`, on the ledger with its `mark`, and tell it. */
  #grant(waiter: Waiter, wanted: Wanted, mark: Pick<Lease, "passed">): void {
    if (waiter.resumes !== undefined) return this.#put(bookResumed(waiter, this.#ledger));
    const made = { ...this.#leaseOf(waiter, wanted), ...mark, ...givingBack(waiter.ask) };
    const lease = isElasticAsk(waiter.ask) ? { ...made, elastic: elasticOf(this.#seams.peaks(), waiter.ask, wanted) } : made;
    this.#add(lease);
    waiter.reply({ ok: true, lease });
  }

  /** The lease that gives the `ask` of its `asker` what is `wanted`. */
  #leaseOf({ ask, asker }: Pick<Waiter, "ask" | "asker">, wanted: Wanted): Lease {
    const service = asker.unit === null ? this.#seams.serviceOf(ask.pid) : null;
    const lease = { id: this.#seams.newId(), unit: asker.unit, name: ask.name, ...wanted, pid: ask.pid, at: this.#seams.now(), baselineBytes: usedNow(this.#ledger, this.#seams.look().sample, { unit: asker.unit, service }), ...(service === null ? {} : { service }) };
    const named = { ...lease, ...(ask.command === undefined ? {} : { command: ask.command }), ...(ask.jobs === undefined ? {} : { asked: ask.jobs }), ...(ask.single === true ? { single: true as const } : {}) };
    const scoped = ask.scope === undefined ? named : { ...named, scope: ask.scope };
    return ask.detached === true ? { ...scoped, detached: true } : scoped;
  }

  /** Take back the leases `isGone` picks. Returns whether any was taken. */
  #takeBack(isGone: LeaseTest): boolean {
    const released = this.#ledger.filter(isGone);
    if (released.length === 0) return false;
    this.#ledger = this.#ledger.filter((lease) => !released.includes(lease));
    for (const { id } of released) {
      this.#beats.delete(id);
      this.#parking.forget(id);
    }
    return true;
  }

  /** Give each waiter whose request now fits its lease, in the order they asked. One that does not fit is passed over, until cores are kept for it. Also called after requests are withdrawn, since cores may have been kept for one of them. */
  serve(): void {
    this.#lapseForMemory();
    // eslint-disable-next-line unicorn/no-useless-spread -- serving one ask may add to the waiters, so the loop walks a copy of them as they were
    for (const waiter of [...this.#waiters]) this.#serveOne(waiter);
  }

  /** Give `waiter` its lease when it now fits and no cores it would take are kept for another. */
  #serveOne(waiter: Waiter): void {
    if (answeredAsSettled(waiter, this.#ledger)) {
      this.#waiters = this.#waiters.filter((each) => each !== waiter);
      return;
    }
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

}
