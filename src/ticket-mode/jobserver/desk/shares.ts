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
import { givingBackOf } from "../called-back.ts";
import type { GivingBack } from "../called-back.types.ts";
import { isFoundAlive } from "../desk-lapsed.ts";
import { madeAgain } from "../desk-leases.ts";
import { CALM_BEFORE_GROWTH_MS, isElastic, resizedTo, shareNow, smallLeases, withMost } from "../elastic.ts";
import type { ElasticLease, ShareNow } from "../elastic.types.ts";
import { shortReason } from "../floor.ts";
import { byWhoTheyGiveTo, isKeptFromGrowing, withoutGrowth } from "../gives-way.ts";
import type { Lease, ShareAnswer, ShareAsk, SmallLease } from "../index.types.ts";
import { isWide, loanReturned } from "../ledger.ts";
import { freeLoans, lentAgain } from "../loans.ts";
import { capFigure, restartedWhenGrown, returnKept } from "../memory-return.ts";
import { parkedShare } from "../parking.ts";
import { isAnyShort, resizable, wideResized } from "../wide.ts";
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
    if (found.parked !== undefined) return parkedShare(found.parked);
    return found.lent === undefined ? this.#resizedShare(found, ask) : this.#lentShare(found, ask);
  }

  /** Answer the holder of `found`, which has cores on loan and says in `ask` what it can use, what is booked to it and what of the loan is free (HEY-616): its booking follows its use, not what it has under way. */
  #lentShare(found: ElasticLease, ask: ShareAsk): ShareAnswer {
    const { book, serve } = this.#parts;
    const lease = lentAgain(withMost(loanReturned(found) as ElasticLease, ask.jobs), found);
    book.put(lease);
    serve();
    const { sample, runCores } = book.look();
    const free = "unavailable" in sample ? 0 : (freeLoans(book.leases(), sample, runCores).get(lease.id) ?? 0);
    return { ok: true, jobs: lease.jobs + free, memoryBytes: capFigure(lease), reason: "it uses less than it holds: what it lent is its own while nobody else is booked it" };
  }

  /** Resize the lease `found`, whose holder asks `ask`, to its share now. */
  #resizedShare(found: ElasticLease, ask: ShareAsk): ShareAnswer {
    const { seams, book, serve } = this.#parts;
    const lease = withMost(found, ask.jobs);
    book.put(lease);
    const { jobs, reason } = this.#shareOf(lease);
    const resized = resizedTo(lease, Math.max(jobs, ask.running, Math.min(lease.suite ?? 0, lease.jobs)));
    book.put(restartedWhenGrown(resized, lease, seams.now()));
    serve();
    return { ok: true, jobs, memoryBytes: capFigure(resized), reason };
  }

  /** What the elastic `lease` may have under way now. */
  #shareOf(lease: ElasticLease): ShareNow {
    const { seams, queue, book } = this.#parts;
    const share = shareNow({ lease, look: book.look(), owed: this.#owed.jobs(lease), settled: this.#isSettled(), kept: queue.reservation() !== null, called: this.#owed.called(lease), isFilled: seams.isFilled, isShortOfMemory: isAnyShort(this.#owed.claims(lease), book.look()) });
    return withoutGrowth(share, lease, queue.asks());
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
    const whole = resizable(book.leases()).filter((each) => each.lent === undefined);
    for (const { id } of whole) {
      const lease = book.leases().find((each) => each.id === id) as ElasticLease;
      book.put(wideResized(lease, { share: this.#shareOf(lease).jobs, called: this.#owed.called(lease).most.get(id) ?? Infinity }));
    }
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
    const lease = madeAgain(book.maker(), ask);
    book.add(lease);
    return lease;
  }

  /** The lease `held` as `ask` says it is: one that `hold` put back knows only what it started with, so it is made again from what its holder runs now. */
  #corrected(held: Lease, ask: ShareAsk): Lease {
    if (held.recalled !== true) return held;
    const { id, baselineBytes } = held;
    return { ...madeAgain(this.#parts.book.maker(), ask), id, baselineBytes, ...returnKept(held) };
  }
}
