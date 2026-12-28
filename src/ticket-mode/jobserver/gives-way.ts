// @ts-check
/**
 * Who gets cores first (HEY-523): the asks of the tickets the board queued itself (`../filled-tickets/filled.ts`) are served after all others, and none takes a core while another ask waits. PURE.
 *
 * ONE EXCEPTION: a filled run that already holds a lease is not held back when it asks again. The ask that waits may need the very cores that lease holds, and the lease may not end until the second ask is served,
 * so both would wait for ever. ADR 0029 excludes such a holder for the same reason.
 *
 * NOTHING IS TAKEN BACK: a lease already given stays. An elastic one of a filled run does not grow while another ask waits.
 */
import { isFilledRun } from "../filled-tickets/filled.ts";
import type { Queue } from "../queue/queue-entries-and-outcomes.ts";
import { runOf } from "../queue/queue-transitions.ts";
import { runUnitName } from "../run-scope/scope.ts";
import type { Waiter } from "./desk.types.ts";
import type { ShareNow } from "./elastic.types.ts";
import { holderWords } from "./elastic.ts";
import type { Asks } from "./gives-way.types.ts";
import type { Lease, WaitingAsk } from "./index.types.ts";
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
 * The asks in the order they are served: those that are not filled first, each part in the order it asked.
 * @param asks the asks that wait, and who is filled
 */
export function inServingOrder(asks: Asks): Waiter[] {
  const { waiters } = asks;
  return [...waiters.filter((each) => !isOfFilled(each, asks)), ...waiters.filter((each) => isOfFilled(each, asks))];
}

/**
 * The asks that cores are taken back for from the elastic `lease`: none that is held back, and a filled one only from another filled run.
 * @param asks the asks that wait, the leases, and who is filled
 * @param lease the lease that would give, when one is asked of
 */
export function claimantsOn(asks: Asks, lease?: Lease): Waiter[] {
  const isFilledLease = lease !== undefined && asks.isFilled(lease.unit);
  return asks.waiters.filter((each) => heldBehind(each, asks) === undefined && (isFilledLease || !isOfFilled(each, asks)));
}

/**
 * The first ask that `waiter` must leave the cores to because it is filled and holds no lease, or undefined when it is held back by none.
 * @param waiter the ask judged, which need not be among those that wait
 * @param asks the asks that wait, the leases, and who is filled
 */
export function heldBehind(waiter: Waiter, asks: Asks): Waiter | undefined {
  const { waiters, ledger } = asks;
  if (!isOfFilled(waiter, asks) || ledger.some((lease) => lease.unit === waiter.asker.unit)) return undefined;
  return waiters.find((each) => !isOfFilled(each, asks));
}

/**
 * `share` of the elastic `lease`, without growth when it is a filled run's and an ask that is not filled waits.
 * @param share what the lease may have under way
 * @param lease the elastic lease
 * @param asks the asks that wait, and who is filled
 */
export function withoutGrowth(share: ShareNow, lease: Lease, asks: Asks): ShareNow {
  const isKept = share.jobs > lease.jobs && asks.isFilled(lease.unit) && asks.waiters.some((each) => !isOfFilled(each, asks));
  return isKept ? { jobs: lease.jobs, reason: "a command of a ticket a person queued waits, so this one does not grow" } : share;
}

/** Why a filled ask is held back behind the ask `first`. PURE. */
export const behindWords = (first: Pick<WaitingAsk, "name" | "unit" | "service" | "waitedMs">): string =>
  `waits behind ${first.name} (${holderWords(first)}), which asked ${minutesWords(first.waitedMs)} ago: a ticket the board queued itself gets its cores after the others`;
