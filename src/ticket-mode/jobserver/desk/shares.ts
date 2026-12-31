// @ts-check
/**
 * The leases whose size changes while they are held: elastic and wide ones.
 *
 * A LEASE TAKEN AS ELASTIC (HEY-291) is resized when its holder asks for its share (`elastic.ts`), and a restarted board, which holds no lease, takes it back on at that ask.
 *
 * AN ASK THAT NAMED NO CORES BOOKS WHAT ITS COMMAND WAS SEEN TO USE (HEY-581, `learnt-cores.ts`), and its lease grows when the command is busy.
 *
 * AN ELASTIC LEASE THAT NAMED A LEAST GIVES CORES BACK to a round that waits for CPU and to an ask that has waited a minute (HEY-526, `called-back.ts`).
 */
import { shortReason } from "../booking/floor.ts";
import { isWide, loanReturned } from "../booking/ledger.ts";
import type { Lease, ShareAnswer, ShareAsk, SmallLease } from "../index.types.ts";
import { givingBackOf } from "../resizing/called-back.ts";
import type { GivingBack } from "../resizing/called-back.types.ts";
import { CALM_BEFORE_GROWTH_MS, isElastic, resizedTo, shareNow, smallLeases, withMost } from "../resizing/elastic.ts";
import type { ElasticLease, ShareNow } from "../resizing/elastic.types.ts";
import { lentAgain, startingLent } from "../resizing/loans.ts";
import { capFigure, restartedWhenGrown, returnKept } from "../resizing/memory-return.ts";
import { isAnyShort, resizable, wideResized } from "../resizing/wide.ts";
import { byWhoTheyGiveTo, isKeptFromGrowing, withoutGrowth } from "../waiting/gives-way.ts";
import { parkedShare } from "../waiting/parking.ts";
import { isFoundAlive } from "./desk-lapsed.ts";
import { madeAgain } from "./desk-leases.ts";
import { Owed } from "./owed.ts";
import type { SharesParts } from "./shares.types.ts";

export class Shares {
  readonly #parts: SharesParts;
  readonly #owed: Owed;
  #calmSince: number | null = null;

  /** The sizes of the leases of the desk with these `parts`. */
  constructor(parts: SharesParts) {
    this.#parts = parts;
    this.#owed = new Owed(parts);
  }

  /** Resize the elastic lease of the process `ask` names to its share now, and give those who wait their turn. */
  share(ask: ShareAsk): ShareAnswer {
    const found = this.#elasticHolderOf(ask);
    if (found === null) return { ok: false, reason: `no process ${ask.pid}` };
    if (!isElastic(found) || isWide(found)) return { ok: false, reason: `the lease of process ${ask.pid} is fixed` };
    return found.parked === undefined ? this.#resizedShare(found, ask) : parkedShare(found.parked);
  }

  /** Resize the lease `found`, whose holder asks `ask`, to its share now. What it has on loan is still its own here and is lent again after (HEY-616), so its booking follows its use and not what it has under way. */
  #resizedShare(found: ElasticLease, ask: ShareAsk): ShareAnswer {
    const { seams, book, serve } = this.#parts;
    const lease = withMost(loanReturned(found) as ElasticLease, ask.jobs);
    book.put(lentAgain(lease, found));
    const { jobs, reason } = this.#shareOf(lease);
    const resized = resizedTo(lease, Math.max(jobs, ask.running, Math.min(lease.suite ?? 0, lease.jobs)));
    const noted = restartedWhenGrown(resized, lease, seams.now());
    book.put(lentAgain(noted, found));
    serve();
    return { ok: true, jobs, memoryBytes: capFigure(resized), reason };
  }

  /** What the elastic `lease` may have under way now, by the rules for one that holds all it may use: what it lent counts as its own, so what others took of that is what the host is short of (HEY-616). */
  #shareOf(lease: ElasticLease): ShareNow {
    const { seams, queue, book } = this.#parts;
    const whole = loanReturned(lease) as ElasticLease;
    const seen = book.look();
    const look = { ...seen, ledger: seen.ledger.map((each) => (each.id === whole.id ? whole : each)) };
    const share = shareNow({ lease: whole, look, owed: this.#owed.jobs(lease), settled: this.#isSettled(), kept: queue.reservation() !== null, called: this.#owed.called(lease), isFilled: seams.isFilled, isShortOfMemory: isAnyShort(this.#owed.claims(lease), seen) });
    return withoutGrowth(share, whole, queue.asks());
  }

  /** The leases that give cores back to those who wait. */
  givingBack(): GivingBack[] {
    return byWhoTheyGiveTo(this.#parts.queue.asks()).flatMap((leases) => givingBackOf(leases, this.#owed.called(leases[0]), (lease) => this.#shareOf(lease).jobs));
  }

  /** How many rounds on open pull requests the call-back serves now (HEY-528): each once, though leases of filled runs and of others may both serve it. */
  calledRounds(): number {
    return new Set(byWhoTheyGiveTo(this.#parts.queue.asks()).flatMap((leases) => this.#owed.called(leases[0]).rounds ?? [])).size;
  }

  /** The leases that hold far less than the host could give. */
  small(): SmallLease[] {
    const { seams, queue, book } = this.#parts;
    const asks = queue.asks();
    const unable = new Set(book.leases().filter((lease) => isKeptFromGrowing(lease, asks)).map(({ id }) => id));
    return smallLeases({ look: book.look(), settled: this.#isSettled(), now: seams.now(), owed: this.#owed.jobs(), kept: queue.reservation() !== null, called: this.#owed.called(), isFilled: seams.isFilled }).filter(({ id }) => !unable.has(id));
  }

  /** Note the time the host's calm began, or that it is over. */
  noteCalm(): void {
    const { seams } = this.#parts;
    const { sample, state } = seams.look();
    const isCalm = !("unavailable" in sample) && state?.state === "calm" && shortReason(sample) === null;
    this.#calmSince = isCalm ? (this.#calmSince ?? seams.now()) : null;
  }

  /** Whether the host has been calm long enough for a lease to grow. */
  #isSettled(): boolean {
    return this.#calmSince !== null && this.#parts.seams.now() - this.#calmSince >= CALM_BEFORE_GROWTH_MS;
  }

  /** Bring each wide lease to its share now, the oldest first (HEY-528). */
  resizeWide(): void {
    const { book } = this.#parts;
    for (const { id } of resizable(book.leases())) {
      const lease = book.leases().find((each) => each.id === id) as ElasticLease;
      book.put(this.#wideAgain(lease));
    }
  }

  /** The wide `lease` at its share now, what it lent lent again. One with cores on loan is left as it is unless they are wanted: what it lent goes back to it on a busy host too (HEY-616). */
  #wideAgain(lease: ElasticLease): Lease {
    const called = this.#owed.called(lease).most.get(lease.id) ?? Infinity;
    if (lease.lent !== undefined && called >= lease.jobs && !this.#isHostShort()) return lease;
    const resized = wideResized(loanReturned(lease) as ElasticLease, { share: this.#shareOf(lease).jobs, called });
    return lentAgain(resized, lease);
  }

  /** Whether the host is under pressure or short of what a lease needs. */
  #isHostShort(): boolean {
    const { sample, state } = this.#parts.seams.look();
    return state?.state === "pressure" || (!("unavailable" in sample) && shortReason(sample) !== null);
  }

  /** The lease of the process `ask` names, corrected or made again when the board does not know it as it is; null when that process is gone. */
  #elasticHolderOf(ask: ShareAsk): Lease | null {
    const held = this.#parts.book.heldBy(ask.pid);
    return held === undefined ? this.#takenBackOn(ask) : this.#corrected(held, ask);
  }

  /** A lease made again for the elastic holder that `ask` names, which a restarted board holds none for, on the ledger; null when that process is gone, or was not found in its sandbox: nothing would ever end that lease. */
  #takenBackOn(ask: ShareAsk): Lease | null {
    const { seams, book } = this.#parts;
    if (!isFoundAlive(seams, ask.pid)) return null;
    const lease = startingLent(madeAgain(book.maker(), ask), seams.now());
    book.add(lease);
    return lease;
  }

  /** The lease `held` as `ask` says it is: one that `hold` put back knows only what it started with, so it is made again from what its holder runs now. */
  #corrected(held: Lease, ask: ShareAsk): Lease {
    if (held.recalled !== true) return held;
    const { id, baselineBytes } = held;
    const { book, seams } = this.#parts;
    return startingLent({ ...madeAgain(book.maker(), ask), id, baselineBytes, ...returnKept(held) }, seams.now());
  }
}
