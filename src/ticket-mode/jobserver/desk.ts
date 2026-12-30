// @ts-check
/**
 * The jobserver's desk (HEY-143): it gives leases, keeps those who wait, and takes leases back. It touches no socket and no file, so it is driven by a test with a host it makes up. It serves the asks of tickets the board queued itself last (HEY-523, `gives-way.ts`).
 *
 * A LEASE TAKEN FROM A SERVICE OUTSIDE THE RUNS (HEY-249) records it, so what the service grows by is not counted beside what the lease still reserves.
 *
 * AN ASK THAT HAS WAITED LONG MAY START ON FEWER JOBS, AND CORES ARE KEPT FOR ONE THAT STILL DOES NOT FIT (HEY-306, `reservation.ts`), so smaller asks that come later do not hold it off for ever. None are kept for one short of memory (HEY-552).
 *
 * A LEASE WHOSE RUN WAITS TO START ITS SUITE IS PARKED (HEY-506, `parking.ts`): it books nothing until `resume`, which goes first and asks for what it had, of which it takes the cores that are free unless it must come back whole (`resumed-lease.ts`, HEY-576).
 *
 * A LEASE TAKEN AS ELASTIC (HEY-291) is resized when its holder asks for its share (`elastic.ts`), and a restarted board, which holds no lease, takes it back on at that ask.
 *
 * AN ASK THAT NAMED NO CORES BOOKS WHAT ITS COMMAND WAS SEEN TO USE (HEY-581, `learnt-cores.ts`), and its lease grows when the command is busy.
 *
 * A SUITE'S ASK (HEY-552, `suite-asks.ts`) takes its least cores on a host under no pressure, the first asked first. A lease not asked for as a suite's is parked and booked again as one (`suite`).
 *
 * AN ELASTIC LEASE THAT NAMED A LEAST GIVES CORES BACK to a round that waits for CPU and to an ask that has waited a minute (HEY-526, `called-back.ts`).
 *
 * A SHARE WHOSE HOLDER LOST ITS CONNECTION, or never had one, IS PUT ON THE LEDGER BY `hold` with no admission check (HEY-339, ADR 0030): the command already runs. The leases may then add up to more than the cores, and nothing more is leased until enough of them end.
 *
 * A COMMAND STOPPED FOR MEMORY RAISES ITS FIGURE (HEY-467): `stopped` records its cap as a peak, since the looks may have seen far less of one that grew fast, and the run's log says it was stopped.
 *
 * A LEASE ENDS when it is released, when the connection that holds it closes, or when its holder is gone at a sweep. A DETACHED lease (`budget acquire`, whose process ends at once) is held by its run, and ends
 * with the run's last scope; a person's shell has no run, so one of theirs ends after `DETACHED_IDLE_MS` (`desk-lapsed.ts`) with no heartbeat.
 */
import { present } from "../../lib/present.ts";
import { elasticOf, isElasticAsk } from "./booking.ts";
import { budgetFor, gigabytes, neverFits, tokensFor, waitReason } from "./budget.ts";
import { calledBy, givingBackOf, NONE_CALLED } from "./called-back.ts";
import type { CalledBack, GivingBack } from "./called-back.types.ts";
import type { DeskSeams, Judging, LeaseFigure, LeaseTest, Pending, Reply, Reservation, SuiteCall, Waiter } from "./desk.types.ts";
import { isFoundAlive, isLapsed } from "./desk-lapsed.ts";
import { heldLease, leaseOf, madeAgain } from "./desk-leases.ts";
import type { Maker } from "./desk-leases.types.ts";
import { leastNow, sizedOn, underLeastOn, wantedNow } from "./desk-sizing.ts";
import { noteStop } from "./desk-stop.ts";
import { answered, answerOf, asStarted, isStartingAtOnce, markedResumed, RunningSuites } from "./desk-suites.ts";
import { canStart, heldBackFor, isShortOfMemoryFor, reservationOf } from "./desk-turns.ts";
import { asOneProcess, narrowest } from "./desk-whole.ts";
import { CALM_BEFORE_GROWTH_MS, isElastic, resizedTo, shareNow, smallLeases, withMost } from "./elastic.ts";
import type { ElasticLease, ShareNow } from "./elastic.types.ts";
import { shortReason } from "./floor.ts";
import { byWhoTheyGiveTo, claimantsOn, inServingOrder, isKeptFromGrowing, withoutGrowth } from "./gives-way.ts";
import type { Asks } from "./gives-way.types.ts";
import { heldBackLeases } from "./held-back.ts";
import type { HeldBack } from "./held-back.types.ts";
import { watchedUse } from "./idle-cores.ts";
import type { Ask, Budget, Held, HoldAnswer, HoldAsk, Lease, Ledger, Look, QueueWords, ShareAnswer, ShareAsk, SmallLease, StoppedAnswer, StoppedAsk, WaitingAsk, Wanted } from "./index.types.ts";
import { asLearntLease, learntWanted } from "./learnt-cores.ts";
import { leaseMemory } from "./lease-memory.ts";
import type { LeaseMemory } from "./lease-memory.types.ts";
import { holderOf, isWide, loansReturned } from "./ledger.ts";
import { capFigure, givingBack, restartedWhenGrown, returnedMemory, returnKept, unusedWhenShort } from "./memory-return.ts";
import { answeredAsSettled, bookResumed, isParked, parkedShare, Parking, resumingWaiter } from "./parking.ts";
import { isShortOfCpu, queueWords, waitingReason } from "./queue-words.ts";
import { runCores } from "./run-cores.ts";
import { askedSince, asSuite, besideWaiter, bookedAsSuite, leaseLeast, notePassed, suiteWaiter } from "./suite-asks.ts";
import { namedAsk } from "./waiting.ts";
import { cutAsk, isAnyShort, owedBy, resizable, wideResized } from "./wide.ts";

/** Why an ask that nothing holds back is still listed: it fits, and is given at the next look. */
const NEXT_LOOK = "waits for the next look at the host";

/** What marks a lease given past the cores kept for another. */
const PASSED = { passed: true } as const;

export class Desk {
  readonly #seams: DeskSeams;
  readonly #beats = new Map<string, number>();
  readonly #parking = new Parking();
  readonly #suites = new RunningSuites();
  /** What the turns are judged by. */
  readonly #judging: Judging = { look: () => this.#look(), now: () => this.#seams.now(), peaks: () => this.#seams.peaks(), waiters: () => this.#waiters, ledger: () => this.#ledger, asks: (asking) => this.#asks(asking) };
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
    const ask = asSuite(asOneProcess(request), this.#look().sample);
    const unit = this.#seams.unitOf(ask.pid);
    const since = askedSince(ask, this.#seams.now());
    const waiter: Waiter = { ask, reply, asker: { unit, pid: ask.pid, ...((ask.single === true) && { single: true as const }) }, since, service: unit === null ? this.#seams.serviceOf(ask.pid) : null, patience: { from: since } };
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

  /** `by` is gone, and any suite it started with it: book the lease of `pid` again, with no admission, when nobody else has it parked. */
  unpark(pid: number, by: object): void {
    const lease = this.#heldBy(pid);
    if (lease === undefined) return;
    this.#suites.ended(lease.id, by);
    this.#put(this.#parking.unpark(lease, by));
  }

  /**
   * Tell `reply` when a suite may start under the lease of the process `pid` of `call`: at once when the lease is a suite's and the host is calm. Else the lease is parked and waits its turn among the suites, but one with a
   * suite already running under it, which only waits for the host.
   */
  suite(call: SuiteCall, reply: Reply): Pending {
    const lease = this.#heldBy(call.pid);
    if (lease === undefined) return answered(reply, { ok: false, reason: `no lease of process ${call.pid}` });
    const started = this.#suites.noting(lease.id, call.by, reply);
    if (isStartingAtOnce(lease, this.#look())) return answered(started, { ok: true, lease });
    return this.#queueSuite(this.#suiteAsk(lease, started, call), reply);
  }

  /** Put `waiter`, a suite's, among those who wait, and tell `reply` why when it must. */
  #queueSuite(waiter: Waiter, reply: Reply): Pending {
    this.#waiters.push(waiter);
    this.serve();
    if (this.#waiters.includes(waiter)) reply({ ok: false, waiting: true, reason: this.#shortage(waiter, wantedNow(this.#judging, waiter)) ?? this.#heldBack(waiter) ?? NEXT_LOOK });
    return this.#withdrawal(waiter);
  }

  /** The ask that waits for the suite that `by` runs, first asked at `askedAt`, under `lease`, which is parked unless another suite runs under it; `reply` is told. */
  #suiteAsk(lease: Lease, reply: Reply, { by, askedAt = this.#seams.now() }: SuiteCall): Waiter {
    const since = askedSince({ suite: true, askedAt }, this.#seams.now());
    if (this.#suites.isRunning(lease.id)) return besideWaiter(lease, reply, since);
    const parked = this.#parking.park(lease, by);
    this.#put(parked);
    const { sample } = this.#look();
    return suiteWaiter(parked, reply, { since, sample, peaks: this.#seams.peaks() });
  }

  /** How `waiter` is taken from those who wait. */
  #withdrawal(waiter: Waiter): Pending {
    return { withdraw: () => { this.#waiters = this.#waiters.filter((each) => each !== waiter); } };
  }

  /** Book again what the parked lease of the process `pid` had, and tell `reply`: at once when it fits, else first among those who wait, with cores kept for it. */
  resume(pid: number, reply: Reply): Pending {
    const lease = this.#heldBy(pid);
    if (lease === undefined || !isParked(lease)) {
      reply(lease === undefined ? { ok: false, reason: `no lease of process ${pid}` } : { ok: true, lease });
      return { withdraw: () => {} };
    }
    const waiter = resumingWaiter(lease, reply, { now: this.#seams.now(), least: leaseLeast(lease, this.#look().sample) });
    this.#waiters = [waiter, ...this.#waiters];
    this.#serveOne(waiter);
    if (this.#waiters.includes(waiter)) reply({ ok: false, waiting: true, reason: this.#shortage(waiter, wantedNow(this.#judging, waiter)) ?? NEXT_LOOK });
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
    if (!isElastic(found) || isWide(found)) return { ok: false, reason: `the lease of process ${ask.pid} is fixed` };
    return found.parked === undefined ? this.#resizedShare(found, ask) : parkedShare(found.parked);
  }

  /** Resize the lease `found`, whose holder asks `ask`, to its share now. */
  #resizedShare(found: ElasticLease, ask: ShareAsk): ShareAnswer {
    const lease = withMost(found, ask.jobs);
    this.#put(lease);
    const { jobs, reason } = this.#shareOf(lease);
    const resized = resizedTo(lease, Math.max(jobs, ask.running, Math.min(lease.suite ?? 0, lease.jobs)));
    this.#put(restartedWhenGrown(resized, lease, this.#seams.now()));
    this.serve();
    return { ok: true, jobs, memoryBytes: capFigure(resized), reason };
  }

  /** What the elastic `lease` may have under way now. */
  #shareOf(lease: ElasticLease): ShareNow {
    const share = shareNow({ lease, look: this.#look(), owed: this.#owed(lease), settled: this.#isSettled(), kept: this.#reservation() !== null, called: this.#called(lease), isFilled: this.#seams.isFilled, isShortOfMemory: isAnyShort(this.#claims(lease), this.#look()) });
    return withoutGrowth(share, lease, this.#asks());
  }

  /** The asks that wait, the leases, and who is filled: with `asking`, an ask that is being answered, among them. */
  #asks(asking?: Waiter): Asks {
    const waiters = asking === undefined || this.#waiters.includes(asking) ? this.#waiters : [...this.#waiters, asking];
    return { waiters, ledger: this.#ledger, isFilled: this.#seams.isFilled, canStart: (waiter) => canStart(this.#judging, waiter) };
  }

  /** What is called back from the elastic leases now (HEY-526), or from `lease`: nothing while the host is under pressure or its floor, when nothing is given. */
  #called(lease?: Lease): CalledBack {
    const look = this.#look();
    const { sample } = look;
    if ("unavailable" in sample || look.state?.state === "pressure" || shortReason(sample) !== null) return NONE_CALLED;
    return calledBy({ ...look, sample }, { rounds: this.#seams.starts?.() ?? [], waiters: claimantsOn(this.#asks(), lease), now: this.#seams.now(), owedTo: (waiter) => this.#owedTo(waiter, look), peaks: this.#seams.peaks() });
  }

  /** The leases that give cores back to those who wait. */
  givingBack(): GivingBack[] {
    return byWhoTheyGiveTo(this.#asks()).flatMap((leases) => givingBackOf(leases, this.#called(leases[0]), (lease) => this.#shareOf(lease).jobs));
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
    const lease = heldLease(this.#maker(), ask);
    this.#add(lease);
    const since = ask.estimated === undefined ? "held before the board restarted" : `started on a local estimate: ${ask.estimated}`;
    this.#seams.log(`jobserver: took on ${lease.name} (${holderOf(lease)}): ${lease.jobs} jobs, ${gigabytes(lease.memoryBytes)} since ${new Date(lease.at).toISOString()}, ${since}`);
    return { ok: true, lease };
  }

  /** The lease of the process `ask` names, corrected or made again when the board does not know it as it is; null when that process is gone. */
  #elasticHolderOf(ask: ShareAsk): Lease | null {
    const held = this.#heldBy(ask.pid);
    return held === undefined ? this.#takenBackOn(ask) : this.#corrected(held, ask);
  }

  /** The leases that hold far less than the host could give. */
  small(): SmallLease[] {
    const asks = this.#asks();
    const unable = new Set(this.#ledger.filter((lease) => isKeptFromGrowing(lease, asks)).map(({ id }) => id));
    return smallLeases({ look: this.#look(), settled: this.#isSettled(), now: this.#seams.now(), owed: this.#owed(), kept: this.#reservation() !== null, called: this.#called(), isFilled: this.#seams.isFilled }).filter(({ id }) => !unable.has(id));
  }

  /** What each lease that is not parked has booked and uses (HEY-560). */
  leaseMemory(): LeaseMemory[] {
    return leaseMemory(this.#ledger, this.#seams.look().sample);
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
    this.#ledger = returnedMemory({ look: this.#look(), now: this.#seams.now() });
    this.#ledger = watchedUse({ ...this.#look(), now: this.#seams.now(), log: this.#seams.log });
    this.#resizeWide();
    this.serve();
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

  /** The jobs owed to the asks that wait, by all leases or by `lease`: none while the host is under pressure or its floor, when nothing is given. A wide lease owes nothing to an ask short of memory, which its cores would not free (HEY-528). */
  #owed(lease?: Lease): number {
    const look = this.#look();
    const { sample } = look;
    if ("unavailable" in sample || look.state?.state === "pressure" || shortReason(sample) !== null) return 0;
    return owedBy(lease, this.#claims(lease), { ...look, sample });
  }

  /** What each ask that `lease`, or any, gives cores to is owed, once what is lent is back. */
  #claims(lease?: Lease): Wanted[] {
    const look = this.#look();
    const returned = { ...look, ledger: loansReturned(look.ledger) };
    return claimantsOn(this.#asks(), lease).map((waiter) => this.#owedTo(waiter, returned));
  }

  /** Bring each wide lease to its share now, the oldest first (HEY-528). */
  #resizeWide(): void {
    for (const { id } of resizable(this.#ledger)) {
      const lease = this.#ledger.find((each) => each.id === id) as ElasticLease;
      this.#put(wideResized(lease, { share: this.#shareOf(lease).jobs, called: this.#called(lease).most.get(id) ?? Infinity }));
    }
  }

  /** How many rounds on open pull requests the call-back serves now (HEY-528): each once, though leases of filled runs and of others may both serve it. */
  calledRounds(): number {
    return new Set(byWhoTheyGiveTo(this.#asks()).flatMap((leases) => this.#called(leases[0]).rounds ?? [])).size;
  }

  /** What `waiter` is owed of the cores lent, on `look`: its jobs, or the fewer it would start with. */
  #owedTo(waiter: Waiter, look: Look): Wanted {
    const sized = sizedOn(this.#judging, waiter, look);
    const least = leastNow(this.#judging, waiter);
    const wanted = least === null || least >= sized.jobs ? sized : cutAsk(this.#seams.peaks(), waiter.ask, { sized, jobs: least });
    return learntWanted(this.#seams.peaks(), waiter, { wanted, sample: look.sample });
  }

  /** A lease made again for the elastic holder that `ask` names, which a restarted board holds none for, on the ledger; null when that process is gone, or was not found in its sandbox: nothing would ever end that lease. */
  #takenBackOn(ask: ShareAsk): Lease | null {
    if (!isFoundAlive(this.#seams, ask.pid)) return null;
    const lease = madeAgain(this.#maker(), ask);
    this.#add(lease);
    return lease;
  }

  /** The lease `held` as `ask` says it is: one that `hold` put back knows only what it started with, so it is made again from what its holder runs now. */
  #corrected(held: Lease, ask: ShareAsk): Lease {
    if (held.recalled !== true) return held;
    const { id, baselineBytes } = held;
    return { ...madeAgain(this.#maker(), ask), id, baselineBytes, ...returnKept(held) };
  }

  /** What a lease is made from now. */
  #maker(): Maker {
    return { seams: this.#seams, ledger: this.#ledger };
  }

  /** Put `lease` on the ledger. */
  #add(lease: Lease): void {
    this.#ledger = [...this.#ledger, lease.givesBack === true ? { ...lease, stepAt: this.#seams.now() } : lease];
    this.#beats.set(lease.id, this.#seams.now()); this.#seams.changed?.();
  }

  /** Put `lease` in the place of the one of its id. */
  #put(lease: Lease): void {
    this.#ledger = this.#ledger.map((each) => (each.id === lease.id ? lease : each)); this.#seams.changed?.();
  }

  /** Answer the new request of `waiter`: a lease, a refusal, or a place among those who wait. */
  #answer(waiter: Waiter): void {
    const { ask, asker, reply } = waiter;
    const wanted = wantedNow(this.#judging, waiter);
    const never = neverFits(asker, narrowest(ask), this.#look().sample);
    const reason = never ?? this.#shortage(waiter, wanted) ?? this.#heldBack(waiter);
    if (reason === null) return this.#grant(waiter, wanted, this.#reservation(waiter) === null ? {} : PASSED);
    if (never !== null || ask.wait !== true) return reply({ ok: false, reason });
    this.#waiters.push(waiter);
    reply({ ok: false, waiting: true, reason: waitingReason(reason, this.#queueWords(waiter)) });
  }

  /** What would let `waiter` start on the host now, or null when the cores it needs are there. A host that gives no jobs at all, as under pressure, says nothing of how many memory holds. */
  #queueWords(waiter: Waiter): QueueWords | null {
    const { ask, asker } = waiter;
    const look = this.#look();
    const memory = budgetFor(asker, look).jobs === 0 ? {} : { memoryJobs: sizedOn(this.#judging, waiter, look).jobs };
    return queueWords(asker, { ...ask, elastic: isElasticAsk(ask), ...memory }, look);
  }

  /** Why the host cannot give `waiter` what is `wanted` now, or null when it can. */
  #shortage(waiter: Waiter, wanted: Wanted): string | null {
    const look = this.#look();
    return waitReason(waiter.asker, wanted, look) ?? underLeastOn(this.#judging, waiter, look);
  }

  /** Why `waiter`, which the host has room for, must leave the cores to another ask, or null. */
  #heldBack(waiter: Waiter): string | null {
    return heldBackFor(this.#judging, waiter);
  }

  /** The reservation that stands now, with `asking` among the asks. */
  #reservation(asking?: Waiter): Reservation | null {
    return reservationOf(this.#judging, asking);
  }

  /** `waiter` as the list names it, when cores are `kept` for the ask named so, if any. */
  #waitingAsk(waiter: Waiter, kept: Waiter | undefined): WaitingAsk {
    const least = leastNow(this.#judging, waiter);
    const short = this.#shortage(waiter, wantedNow(this.#judging, waiter));
    const free = this.#freeWhenShort(waiter, short);
    const words = this.#queueWords(waiter);
    return {
      ...namedAsk(waiter, this.#seams.now()), ...(!(least === null || least === waiter.ask.jobs) && { least }), reason: short ?? this.#heldBack(waiter) ?? NEXT_LOOK,
      ...(free !== null && { freeJobs: free }), ...((waiter === kept) && { reserved: true as const }),
      ...(!(words === null || words.stuck === null) && { cannotStart: words.sentence }),
      ...unusedWhenShort(short, this.#ledger), ...(isShortOfMemoryFor(this.#judging, waiter) && { shortOfMemory: true as const }),
    };
  }

  /** The free cores when they are why `waiter` waits, as `short` says, else null. */
  #freeWhenShort(waiter: Waiter, short: string | null): number | null {
    const look = this.#look();
    const { sample } = look;
    if (short === null || "unavailable" in sample || !isShortOfCpu(short)) return null;
    return tokensFor(waiter.asker, { ...look, sample });
  }

  /** Put the lease of `waiter`, for what is `wanted`, on the ledger with its `mark`, and tell it. */
  #grant(waiter: Waiter, wanted: Wanted, mark: Pick<Lease, "passed">): void {
    if (waiter.below === true) return waiter.reply(answerOf(this.#heldBy(waiter.ask.pid)));
    notePassed(waiter, inServingOrder(this.#asks(waiter)), this.#seams.now());
    if (waiter.resumes !== undefined) return this.#book(waiter, wanted);
    const made = { ...leaseOf(this.#maker(), waiter, wanted), ...mark, ...givingBack(waiter.ask) };
    const sized = isElasticAsk(waiter.ask) ? { ...made, elastic: elasticOf(this.#seams.peaks(), waiter.ask, wanted) } : made;
    const learnt = asLearntLease(sized);
    const lease = waiter.ask.suite === true ? asStarted(learnt, waiter.ask, this.#look().sample) : learnt;
    this.#add(lease);
    waiter.reply({ ok: true, lease });
  }

  /** Book the parked lease that `waiter` asks for again with what is `wanted`: as a suite's when it asks as one. */
  #book(waiter: Waiter, wanted: Wanted): void {
    if (waiter.ask.suite !== true) return this.#put(bookResumed(waiter, this.#ledger, wanted));
    const parked = present(this.#ledger.find((each) => each.id === waiter.resumes?.id), "the parked lease that is booked again");
    const { sample } = this.#look();
    const lease = bookedAsSuite(parked, wanted, leaseLeast(parked, sample));
    this.#parking.forget(lease.id);
    this.#put(lease);
    waiter.reply({ ok: true, lease });
  }

  /** Take back the leases `isGone` picks. Returns whether any was taken. */
  #takeBack(isGone: LeaseTest): boolean {
    const released = this.#ledger.filter(isGone);
    if (released.length === 0) return false;
    this.#ledger = this.#ledger.filter((lease) => !released.includes(lease)); this.#seams.changed?.();
    for (const { id } of released) this.#forget(id);
    return true;
  }

  /** Keep nothing of the lease `id`, which has ended. */
  #forget(id: string): void {
    this.#beats.delete(id);
    this.#parking.forget(id);
    this.#suites.forget(id);
  }

  /** Give each waiter whose request now fits its lease, in serving order. One that does not fit is passed over, until cores are kept for it. Also called after requests are withdrawn, since cores may have been kept for one of them. */
  serve(): void {
    for (const waiter of inServingOrder(this.#asks())) this.#serveOne(waiter);
  }

  /** Give `waiter` its lease when it now fits and no cores it would take are kept for another. */
  #serveOne(waiter: Waiter): void {
    for (const marked of markedResumed(waiter, this.#look())) this.#put(marked);
    if (answeredAsSettled(waiter, this.#ledger)) {
      this.#waiters = this.#waiters.filter((each) => each !== waiter);
      return;
    }
    const wanted = wantedNow(this.#judging, waiter);
    if (this.#shortage(waiter, wanted) !== null || this.#heldBack(waiter) !== null) return;
    const kept = this.#reservation();
    this.#waiters = this.#waiters.filter((each) => each !== waiter);
    this.#grant(waiter, wanted, kept === null || kept.waiter === waiter ? {} : PASSED);
  }
}
