// @ts-check
/** The list of the asks that wait, as it is shown: what each asks for, why it waits, and whether cores are kept for it. It changes nothing. */
import type { Waiter } from "../desk.types.ts";
import type { WaitingAsk } from "../index.types.ts";
import { unusedWhenShort } from "../resizing/memory-return.ts";
import { namedAsk } from "../waiting/waiting.ts";
import { leastNow, wantedNow } from "./desk-sizing.ts";
import { freeWhenShort, isShortOfMemoryFor, queueWordsFor } from "./desk-turns.ts";
import { NEXT_LOOK } from "./queue.ts";
import type { Listing } from "./waiting-list.types.ts";

/** The asks that wait in the queue of `listing`, in the order they asked. */
export function waitingList(listing: Listing): WaitingAsk[] {
  const kept = listing.queue.reservation()?.waiter;
  return listing.queue.waiters().map((waiter) => waitingAsk(listing, waiter, kept));
}

/** `waiter` as the list made from the `queue`, the `book` and the clock `now` names it, when cores are `kept` for the ask named so, if any. */
function waitingAsk({ queue, book, now }: Listing, waiter: Waiter, kept: Waiter | undefined): WaitingAsk {
  const least = leastNow(queue.judging, waiter);
  const short = queue.shortage(waiter, wantedNow(queue.judging, waiter));
  const free = freeWhenShort(queue.judging, waiter, short);
  const words = queueWordsFor(queue.judging, waiter);
  return {
    ...namedAsk(waiter, now()), ...(!(least === null || least === waiter.ask.jobs) && { least }), reason: short ?? queue.heldBack(waiter) ?? NEXT_LOOK,
    ...(free !== null && { freeJobs: free }), ...((waiter === kept) && { reserved: true as const }),
    ...(!(words === null || words.stuck === null) && { cannotStart: words.sentence }),
    ...unusedWhenShort(short, book.leases()), ...(isShortOfMemoryFor(queue.judging, waiter) && { shortOfMemory: true as const }),
  };
}
