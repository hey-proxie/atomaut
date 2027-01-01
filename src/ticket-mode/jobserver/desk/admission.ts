// @ts-check
/**
 * Who is given a lease, and when: a new ask is answered, and those who wait are served in their turn.
 *
 * A LEASE TAKEN FROM A SERVICE OUTSIDE THE RUNS (HEY-249) records it, so what the service grows by is not counted beside what the lease still reserves.
 */
import { present } from "../../../lib/present.ts";
import { elasticOf, isElasticAsk } from "../booking/booking.ts";
import { asLearntLease } from "../booking/learnt-cores.ts";
import { neverFits } from "../budget.ts";
import type { Waiter } from "../desk.types.ts";
import type { Lease, Wanted } from "../index.types.ts";
import { startingLent } from "../resizing/loans.ts";
import { givingBack, owedFromStart } from "../resizing/memory-return.ts";
import { inServingOrder } from "../waiting/gives-way.ts";
import { endingOf } from "../waiting/memory-wait-log.ts";
import { answeredAsSettled, bookResumed } from "../waiting/parking.ts";
import { waitingReason } from "../waiting/queue-words.ts";
import { bookedAsSuite, leaseLeast, notePassed } from "../waiting/suite-asks.ts";
import type { AdmissionParts } from "./admission.types.ts";
import { leaseOf } from "./desk-leases.ts";
import { wantedNow } from "./desk-sizing.ts";
import { answerOf, asStarted, markedResumed } from "./desk-suites.ts";
import { queueWordsFor } from "./desk-turns.ts";
import { narrowest } from "./desk-whole.ts";

/** What marks a lease given past the cores kept for another. */
const PASSED = { passed: true } as const;

export class Admission {
  readonly #parts: AdmissionParts;

  /** An admission that works on the `parts` of a desk. */
  constructor(parts: AdmissionParts) {
    this.#parts = parts;
  }

  /** Answer the new request of `waiter`: a lease, a refusal, or a place among those who wait. */
  answer(waiter: Waiter): void {
    const { queue, book } = this.#parts;
    const { ask, asker, reply } = waiter;
    const wanted = wantedNow(queue.judging, waiter);
    const never = neverFits(asker, narrowest(ask), book.look().sample);
    const reason = never ?? queue.shortage(waiter, wanted) ?? queue.heldBack(waiter);
    if (reason === null) return this.#grant(waiter, wanted, queue.reservation(waiter) === null ? {} : PASSED);
    if (never !== null || ask.wait !== true) return reply({ ok: false, reason });
    queue.join(waiter);
    queue.noteMemoryWaits();
    reply({ ok: false, waiting: true, reason: waitingReason(reason, queueWordsFor(queue.judging, waiter)) });
  }

  /** Put the lease of `waiter`, for what is `wanted`, on the ledger with its `mark`, and tell it. The ledger may book it less than it is told it holds, with the rest lent (HEY-634). */
  #grant(waiter: Waiter, wanted: Wanted, mark: Pick<Lease, "passed">): void {
    const { seams, queue, book } = this.#parts;
    if (waiter.below === true) return waiter.reply(answerOf(book.heldBy(waiter.ask.pid)));
    notePassed(waiter, inServingOrder(queue.asks(waiter)), seams.now());
    if (waiter.resumes !== undefined) return this.#bookAgain(waiter, wanted);
    const made = { ...leaseOf(book.maker(), waiter, wanted), ...mark, ...givingBack(waiter.ask), ...owedFromStart(wanted) };
    const sized = isElasticAsk(waiter.ask) ? { ...made, elastic: elasticOf(seams.peaks(), waiter.ask, wanted) } : made;
    const learnt = asLearntLease(sized);
    const lease = waiter.ask.suite === true ? asStarted(learnt, waiter.ask, book.look().sample) : learnt;
    book.add(startingLent(lease, seams.now()));
    waiter.reply({ ok: true, lease });
  }

  /** Book the parked lease that `waiter` asks for again with what is `wanted`: as a suite's when it asks as one. */
  #bookAgain(waiter: Waiter, wanted: Wanted): void {
    const { book, parking, seams } = this.#parts;
    if (waiter.ask.suite !== true) return book.put(bookResumed(waiter, book.leases(), wanted));
    const parked = present(book.leases().find((each) => each.id === waiter.resumes?.id), "the parked lease that is booked again");
    const { sample } = book.look();
    const lease = bookedAsSuite(parked, wanted, leaseLeast(parked, sample));
    parking.forget(lease.id);
    book.put(startingLent(lease, seams.now()));
    waiter.reply({ ok: true, lease });
  }

  /** Give each waiter whose request now fits its lease, in serving order. One that does not fit is passed over, until cores are kept for it. Also called after requests are withdrawn, since cores may have been kept for one of them. */
  serve(): void {
    for (const waiter of inServingOrder(this.#parts.queue.asks())) this.serveOne(waiter);
    this.#parts.queue.noteMemoryWaits();
  }

  /** Give `waiter` its lease when it now fits and no cores it would take are kept for another. */
  serveOne(waiter: Waiter): void {
    const { queue, book } = this.#parts;
    for (const marked of markedResumed(waiter, book.look())) book.put(marked);
    if (answeredAsSettled(waiter, book.leases())) return queue.leave(waiter, endingOf(waiter, book.leases()));
    const wanted = wantedNow(queue.judging, waiter);
    if (queue.shortage(waiter, wanted) !== null || queue.heldBack(waiter) !== null) return;
    const kept = queue.reservation();
    queue.leave(waiter, endingOf(waiter, book.leases()));
    this.#grant(waiter, wanted, kept === null || kept.waiter === waiter ? {} : PASSED);
  }
}
