// @ts-check
/** What those who wait are owed of the cores that leases hold: the jobs owed, and what is called back for them (HEY-526, HEY-528). It changes nothing. */
import { shortReason } from "../booking/floor.ts";
import { learntWanted } from "../booking/learnt-cores.ts";
import { loansReturned } from "../booking/ledger.ts";
import type { Waiter } from "../desk.types.ts";
import type { Lease, Look, Wanted } from "../index.types.ts";
import { calledBy, NONE_CALLED } from "../resizing/called-back.ts";
import type { CalledBack } from "../resizing/called-back.types.ts";
import { cutAsk, owedBy } from "../resizing/wide.ts";
import { callingAsks, claimantsOn } from "../waiting/gives-way.ts";
import { leastNow, sizedOn } from "./desk-sizing.ts";
import type { OwedParts } from "./owed.types.ts";

export class Owed {
  readonly #parts: OwedParts;

  /** What is owed to those who wait in the queue of these `parts`. */
  constructor(parts: OwedParts) {
    this.#parts = parts;
  }

  /** What is called back from the leases now (HEY-526, HEY-655): nothing while the host is under pressure or its floor, when nothing is given. */
  called(): CalledBack {
    const { seams, queue, book } = this.#parts;
    const look = book.look();
    const { sample } = look;
    if ("unavailable" in sample || look.state?.state === "pressure" || shortReason(sample) !== null) return NONE_CALLED;
    return calledBy({ ...look, sample }, { rounds: seams.starts?.() ?? [], waiters: callingAsks(queue.asks()), now: seams.now(), owedTo: (waiter) => this.#owedTo(waiter, look), peaks: seams.peaks(), isFilled: seams.isFilled });
  }

  /** The jobs owed to the asks that wait, by all leases or by `lease`: none while the host is under pressure or its floor, when nothing is given. A wide lease owes nothing to an ask short of memory, which its cores would not free (HEY-528). */
  jobs(lease?: Lease): number {
    const look = this.#parts.book.look();
    const { sample } = look;
    if ("unavailable" in sample || look.state?.state === "pressure" || shortReason(sample) !== null) return 0;
    return owedBy(lease, this.claims(lease), { ...look, sample });
  }

  /** What each ask that `lease`, or any, gives cores to is owed, once what is lent is back. */
  claims(lease?: Lease): Wanted[] {
    const { queue, book } = this.#parts;
    const look = book.look();
    const returned = { ...look, ledger: loansReturned(look.ledger) };
    return claimantsOn(queue.asks(), lease).map((waiter) => this.#owedTo(waiter, returned));
  }

  /** What `waiter` is owed of the cores lent, on `look`: its jobs, or the fewer it would start with. */
  #owedTo(waiter: Waiter, look: Look): Wanted {
    const { seams, queue } = this.#parts;
    const sized = sizedOn(queue.judging, waiter, look);
    const least = leastNow(queue.judging, waiter);
    const wanted = least === null || least >= sized.jobs ? sized : cutAsk(seams.peaks(), waiter.ask, { sized, jobs: least });
    return learntWanted(seams.peaks(), waiter, { wanted, sample: look.sample });
  }
}
