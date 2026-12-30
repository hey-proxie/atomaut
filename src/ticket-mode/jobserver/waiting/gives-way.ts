// @ts-check
/**
 * Who gets cores first (HEY-523): the asks of the tickets the board queued itself (`../../filled-tickets/filled.ts`) are served after all others, and none takes a core while another ask waits. PURE.
 *
 * WHO IS NOT HELD BACK, since both would otherwise wait for ever: a filled run that already holds a lease is not held back when it asks again. The ask that waits may need the very cores that lease holds, and the lease may not end until the second ask is served.
 * ADR 0029 excludes such a holder for the same reason. For the same reason its parked lease is booked again first, as any is (HEY-506).
 *
 * NOR IS A FILLED ASK HELD BEHIND ONE THAT CANNOT START WHILE THE LIVE RUNS LAST (`canStart`): it may wait for the filled run itself to end, which it would not while its command never started.
 *
 * NOTHING IS TAKEN BACK: a lease already given stays. An elastic one of a filled run does not grow while another ask waits.
 */
import { isFilledRun } from "../../filled-tickets/filled.ts";
import type { Queue } from "../../queue/queue-entries-and-outcomes.ts";
import { runOf } from "../../queue/queue-transitions.ts";
import { runUnitName } from "../../run-scope/scope.ts";
import type { Waiter } from "../desk.types.ts";
import type { Lease, WaitingAsk } from "../index.types.ts";
import { holderWords, isElastic } from "../resizing/elastic.ts";
import type { ShareNow } from "../resizing/elastic.types.ts";
import type { Asks } from "./gives-way.types.ts";
import { suitesInTurn } from "./suite-asks.ts";
import { minutesWords } from "./waiting.ts";

/**
 * Whether `unit` is the run of a filled ticket. A person's shell, a service, a reviewer and a writer run are never filled.
 * @param queue the queue that names the runs
 * @param unit the run's unit, or null for none
 */
export function isFilledUnit(queue: Queue, unit: string | null): boolean {
  const entry = queue.entries.find((each) => runUnitName(runOf(each)) === unit);
  return entry !== undefined && isFilledRun(queue, entry);
}

const isOfFilled = ({ asker }: Waiter, { isFilled }: Asks): boolean => isFilled(asker.unit);

/**
 * The asks that cores are taken back for from the elastic `lease`: none that is held back, and a filled one only from another filled run.
 * @param asks the asks that wait, the leases, and who is filled
 * @param lease the lease that would give, when one is asked of
 */
export function claimantsOn(asks: Asks, lease?: Lease): Waiter[] {
  const isFilledLease = lease !== undefined && asks.isFilled(lease.unit);
  return inServingOrder(asks).filter((each) => heldBehind(each, asks) === undefined && (isFilledLease || !isOfFilled(each, asks)));
}

/**
 * The asks in the order they are served: those that book a parked lease again, then those that are not filled, then the filled ones, each part in the order it has. The suites of a part are in the order they asked (HEY-552), and one that books its lease as a suite's is not put in front.
 * @param asks the asks that wait, and who is filled
 */
export function inServingOrder(asks: Asks): Waiter[] {
  const rank = (waiter: Waiter): number => (waiter.resumes === undefined || waiter.ask.suite === true ? 1 + Number(isOfFilled(waiter, asks)) : 0);
  return suitesInTurn(asks.waiters.toSorted((a, b) => rank(a) - rank(b)), rank);
}

/**
 * The first ask that `waiter` must leave the cores to because it is filled and holds no lease, or undefined when it is held back by none.
 * @param waiter the ask judged, which need not be among those that wait
 * @param asks the asks that wait, the leases, and who is filled
 */
export function heldBehind(waiter: Waiter, asks: Asks): Waiter | undefined {
  const { waiters, ledger } = asks;
  if (!isOfFilled(waiter, asks) || ledger.some((lease) => lease.unit === waiter.asker.unit)) return undefined;
  return waiters.find((each) => !isOfFilled(each, asks) && asks.canStart(each));
}

/**
 * Whether the elastic `lease` may not grow now: it is a filled run's, and an ask that is not filled waits.
 * @param lease the lease asked about
 * @param asks the asks that wait, and who is filled
 */
export const isKeptFromGrowing = (lease: Lease, asks: Asks): boolean => isElastic(lease) && asks.isFilled(lease.unit) && asks.waiters.some((each) => !isOfFilled(each, asks));

/**
 * `share` of the elastic `lease`, without growth when it is kept from growing.
 * @param share what the lease may have under way
 * @param lease the elastic lease
 * @param asks the asks that wait, and who is filled
 */
export function withoutGrowth(share: ShareNow, lease: Lease, asks: Asks): ShareNow {
  const isKept = share.jobs > lease.jobs && isKeptFromGrowing(lease, asks);
  return isKept ? { jobs: lease.jobs, reason: "a command of a ticket a person queued waits, so this one does not grow" } : share;
}

/** The leases of `asks` in two parts, those of no filled run and those of filled ones, since each gives cores back to asks of its own; an empty part is left out. PURE. */
export function byWhoTheyGiveTo(asks: Asks): Lease[][] {
  const { ledger, isFilled } = asks;
  const parts = [ledger.filter((lease) => !isFilled(lease.unit)), ledger.filter((lease) => isFilled(lease.unit))];
  return parts.filter((part) => part.length > 0);
}

/** Why a filled ask is held back behind the ask `first`. PURE. */
export const behindWords = (first: Pick<WaitingAsk, "name" | "unit" | "service" | "waitedMs">): string =>
  `waits behind ${first.name} (${holderWords(first)}), which asked ${minutesWords(first.waitedMs)} ago: a ticket the board queued itself gets its cores after the others`;
