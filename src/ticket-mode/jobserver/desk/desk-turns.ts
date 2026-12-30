// @ts-check
/**
 * Whose turn it is at the desk (HEY-306, HEY-552): the ask cores are kept for, why an ask the host has room for must still wait, whether one that waits could start, and what it is told of the cores. It reads the desk through `judging` and
 * changes nothing but an ask's `patience`.
 */
import type { HostSample } from "../../host-pressure/sample.types.ts";
import { isElasticAsk } from "../booking/booking.ts";
import { holderOf, leaseBytes, owingNoneTo } from "../booking/ledger.ts";
import { budgetFor, shortOfMemory, tokensFor } from "../budget.ts";
import type { Bounds, InTurn, Judging, Reservation, Waiter } from "../desk.types.ts";
import type { Lease, QueueWords } from "../index.types.ts";
import { behindWords, heldBehind, inServingOrder } from "../waiting/gives-way.ts";
import { isShortOfCpu, queueWords } from "../waiting/queue-words.ts";
import { capacityOf, isOneJob, PASSED_OVER_MS, roomPast, SHORT_OF_MEMORY_LIMIT_MS } from "../waiting/reservation.ts";
import { isPassedEnough, isWaitingSuite, suiteAhead, turnWords } from "../waiting/suite-asks.ts";
import { keptWords, namedAsk } from "../waiting/waiting.ts";
import { leastNow, sizedOn, underLeastOn, wantedNow } from "./desk-sizing.ts";

/** Why `waiter`, which the host has room for, must leave the cores to an ask served before it, or to the ask they are kept for, by `judging`, or null. */
export function heldBackFor(judging: Judging, waiter: Waiter): string | null {
  if (waiter.below === true) return null;
  return aheadWords(judging, waiter) ?? reservedWords(judging, waiter);
}

/** Why `waiter` waits behind one served before it, by `judging`, or null. */
function aheadWords(judging: Judging, waiter: Waiter): string | null {
  const asks = judging.asks(waiter);
  const first = heldBehind(waiter, asks);
  if (first !== undefined) return behindWords(namedAsk(first, judging.now()));
  const ahead = suiteAhead(waiter, inServingOrder(asks), (each) => isKeptFor(judging, each));
  return ahead === undefined ? null : turnWords(namedAsk(ahead, judging.now()));
}

/** Whether no later suite may pass that of `waiter` now, by `judging`: it has been passed over for all it may be, could start, and waits for no memory that nothing would free. */
function isKeptFor(judging: Judging, waiter: Waiter): boolean {
  return isPassedEnough(waiter, judging.now()) && canStart(judging, waiter) && isMemoryComing(judging, waiter);
}

/** Whether `waiter` is not short of memory by `judging`, or would not be once the leases of those who do not wait have ended and freed what they booked, or use when that is more. */
function isMemoryComing(judging: Judging, waiter: Waiter): boolean {
  const look = judging.look();
  const { sample } = look;
  if ("unavailable" in sample || look.state?.state === "pressure" || !isShortOfMemoryFor(judging, waiter)) return true;
  const others = endingFor(judging, waiter);
  const later = { ...look, ledger: owingNoneTo(look.ledger, (lease) => others.some((other) => other.id === lease.id)), sample: { ...sample, availableBytes: sample.availableBytes + heldBy(others, sample) } };
  return shortOfMemory(sizedOn(judging, waiter, later), later) === null && underLeastOn(judging, waiter, later) === null;
}

/** The leases of `judging` whose holders do not wait, `waiter` among those who do. */
function endingFor(judging: Judging, waiter: Waiter): Lease[] {
  const waiting = new Set([waiter, ...judging.waiters()].map((each) => holderOf(each.asker)));
  return judging.ledger().filter((lease) => !waiting.has(holderOf(lease)));
}

/** The memory that the `leases` booked, or use by `sample` when that is more. PURE. */
const heldBy = (leases: readonly Lease[], sample: HostSample): number => leases.reduce((sum, lease) => sum + Math.max(lease.memoryBytes, leaseBytes(lease, sample) ?? 0), 0);

/** Whether `waiter` is short of memory for what it would be given now, by `judging`. */
export function isShortOfMemoryFor(judging: Judging, waiter: Waiter): boolean {
  const look = judging.look();
  const { sample } = look;
  if ("unavailable" in sample) return false;
  return shortOfMemory(wantedNow(judging, waiter), { ...look, sample }) !== null || underLeastOn(judging, waiter, look) !== null;
}

/** Whether leases that end can give `waiter` its cores by `judging`, and it has not been short of memory, which no lease's end promises, for {@link SHORT_OF_MEMORY_LIMIT_MS}. */
export function canStart(judging: Judging, waiter: Waiter): boolean {
  const { least, capacity } = boundsOf(judging, waiter);
  return least <= capacity && (judging.now() - waiter.since < SHORT_OF_MEMORY_LIMIT_MS || !isShortOfMemoryFor(judging, waiter));
}

/** The fewest jobs `waiter` needs, and the cores it could take once leases end, by `judging`. */
function boundsOf(judging: Judging, waiter: Waiter): Bounds {
  const least = leastNow(judging, waiter) ?? waiter.resumes?.wanted.jobs ?? waiter.ask.minJobs ?? 1;
  const askers = judging.waiters().map((each) => each.asker);
  return { least, capacity: capacityOf(waiter.asker, judging.look(), askers) };
}

/** Why `waiter` must leave the cores to the ask they are kept for, by `judging`, or null. */
function reservedWords(judging: Judging, waiter: Waiter): string | null {
  const kept = reservationOf(judging, waiter);
  if (kept === null || kept.waiter === waiter) return null;
  const passed = judging.ledger().filter((lease) => lease.passed === true).length;
  if (isOneJob(waiter.ask) && passed < kept.room) return null;
  return keptWords(namedAsk(kept.waiter, judging.now()));
}

/** The reservation that stands now by `judging`, with `asking` among the asks: that of the first in serving order passed over for long which leases that end could satisfy. It has it until it is given its lease. */
export function reservationOf(judging: Judging, asking?: Waiter): Reservation | null {
  const asks = judging.asks(asking);
  const inOrder = inServingOrder(asks);
  for (const waiter of inOrder) {
    const kept = isLetBy(judging, waiter, { asks, inOrder }) ? null : reservationFor(judging, waiter);
    if (kept !== null) return kept;
  }
  return null;
}

/** The reservation `waiter` would have by `judging`, or null when it has waited too little, could not be satisfied by leases that end, or is short of memory: no core is kept for such a run (HEY-552). A suite has none before it has been passed over for all it may be. */
function reservationFor(judging: Judging, waiter: Waiter): Reservation | null {
  if (!isOverdue(judging, waiter)) return null;
  const { least, capacity } = boundsOf(judging, waiter);
  if (least > capacity || isShortOfMemoryFor(judging, waiter)) return null;
  return { waiter, room: roomPast(capacity, least) };
}

/** Whether `waiter` has waited long enough by `judging` for cores to be kept for it. */
function isOverdue(judging: Judging, waiter: Waiter): boolean {
  if (judging.now() - waiter.patience.from < PASSED_OVER_MS) return false;
  return !isWaitingSuite(waiter) || isPassedEnough(waiter, judging.now());
}

/** Whether `waiter`, one of the `asks` that are `inOrder`, gets no reservation by `judging` whatever it lacks: it only waits for the host, is a suite that cannot start, or is held behind another. */
function isLetBy(judging: Judging, waiter: Waiter, { asks, inOrder }: InTurn): boolean {
  const isUnableSuite = isWaitingSuite(waiter) && !asks.canStart(waiter);
  if (isUnableSuite || waiter.below === true) return true;
  return heldBehind(waiter, asks) !== undefined || suiteAhead(waiter, inOrder, (each) => isKeptFor(judging, each)) !== undefined;
}

/** What would let `waiter` start on the host now, by `judging`, or null when the cores it needs are there. A host that gives no jobs at all, as under pressure, says nothing of how many memory holds. */
export function queueWordsFor(judging: Judging, waiter: Waiter): QueueWords | null {
  const { ask, asker } = waiter;
  const look = judging.look();
  const memory = budgetFor(asker, look).jobs === 0 ? {} : { memoryJobs: sizedOn(judging, waiter, look).jobs };
  return queueWords(asker, { ...ask, elastic: isElasticAsk(ask), ...memory }, look);
}

/** The free cores by `judging` when they are why `waiter` waits, as `short` says, else null. */
export function freeWhenShort(judging: Judging, waiter: Waiter, short: string | null): number | null {
  const look = judging.look();
  const { sample } = look;
  if (short === null || "unavailable" in sample || !isShortOfCpu(short)) return null;
  return tokensFor(waiter.asker, { ...look, sample });
}
