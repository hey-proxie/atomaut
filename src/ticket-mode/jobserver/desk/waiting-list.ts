// @ts-check
/** The list of the asks that wait, as it is shown: what each asks for, why it waits, and whether cores are kept for it. It changes nothing. */
import type { Waiter } from "../desk.types.ts";
import type { Holder, WaitingAsk } from "../index.types.ts";
import { holderLabel, isKeeping } from "../resizing/called-back.ts";
import { unusedWhenShort } from "../resizing/memory-return.ts";
import { isWaitingForCores, namedAsk } from "../waiting/waiting.ts";
import { leastNow, wantedNow } from "./desk-sizing.ts";
import { freeWhenShort, isShortOfMemoryFor, queueWordsFor } from "./desk-turns.ts";
import { NEXT_LOOK } from "./queue.ts";
import type { Listing, Why } from "./waiting-list.types.ts";

/** The asks that wait in the queue of `listing`, in the order they asked. */
export function waitingList(listing: Listing): WaitingAsk[] {
  const kept = listing.queue.reservation()?.waiter;
  return listing.queue.waiters().map((waiter) => waitingAsk(listing, waiter, kept));
}

/** `waiter` as the list made from the `queue`, the `book` and the clock `now` names it, when cores are `kept` for the ask named so, if any. */
function waitingAsk({ queue, book, now }: Listing, waiter: Waiter, kept: Waiter | undefined): WaitingAsk {
  const least = leastNow(queue.judging, waiter);
  const short = queue.shortage(waiter, wantedNow(queue.judging, waiter));
  const words = queueWordsFor(queue.judging, waiter);
  return {
    ...namedAsk(waiter, now()), ...(!(least === null || least === waiter.ask.jobs) && { least }),
    ...whyItWaits({ queue, book }, waiter, short), ...((waiter === kept) && { reserved: true as const }),
    ...(!(words === null || words.stuck === null) && { cannotStart: words.sentence }),
    ...unusedWhenShort(short, book.leases()),
  };
}

/** Why `waiter`, `short` of what it is when the host cannot give it, waits in `queue`, and who holds the most of `book` when that is for cores. */
function whyItWaits({ queue, book }: Pick<Listing, "queue" | "book">, waiter: Waiter, short: string | null): Why {
  const free = freeWhenShort(queue.judging, waiter, short);
  const isShort = isShortOfMemoryFor(queue.judging, waiter);
  const said = { reason: short ?? queue.heldBack(waiter) ?? NEXT_LOOK, ...(free !== null && { freeJobs: free }) };
  const holder = !isShort && isWaitingForCores(said) ? largestHolder(book) : null;
  return { ...said, ...(isShort && { shortOfMemory: true as const }), ...(holder !== null && { holder }) };
}

/** The lease of `book` that has the most cores booked, the oldest of equals, as one that waits is told of it; null with none that holds any, or on a host that cannot be read. */
function largestHolder(book: Listing["book"]): Holder | null {
  const { sample } = book.look();
  const [largest] = book.leases().filter((lease) => lease.parked === undefined).toSorted((a, b) => b.jobs - a.jobs || a.at - b.at);
  if (largest === undefined || "unavailable" in sample) return null;
  const { name, jobs } = largest;
  return { name, label: holderLabel(largest), jobs, cores: sample.cores, ...(isKeeping(largest) && { isKeeping: true as const }) };
}
