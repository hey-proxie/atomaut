// @ts-check
/**
 * What a filled ticket's start gives way to (HEY-523): any ticket a person queued that waits, runs, holds or waits for cores of the budget, or holds a lease of the fleet; and another filled run that is under way, since they
 * run one at a time. A round, a Decisions round, a talk session and an interrupted run are no new work, and start as before. PURE.
 */
import { waitsOn } from "../board-view/pull-status-and-notes/status-and-holds.ts";
import { isLive, type Entry, type Queue } from "../queue/queue-entries-and-outcomes.ts";
import { runOf } from "../queue/queue-transitions.ts";
import { isSlotFree } from "../queue/slot-free-wait.ts";
import { runUnitName } from "../run-scope/scope.ts";
import { startKindOf } from "../start-order/order.ts";
import type { StartKind } from "../start-order/order.types.ts";
import { waitKey } from "../wait-on/wait-types.ts";
import { isFilledRun } from "./filled.ts";
import type { GiveWayWorld, PersonsTicket } from "./give-way.types.ts";

/** The starts that are new work. */
const NEW_WORK: ReadonlySet<StartKind> = new Set(["first", "planned", "step"]);

/**
 * What the start of `candidate` gives way to, in the words of its card, or null when it may go on to be asked whether the host has room. The first ticket in queue order is named, so the line does not change at each pass.
 * @param candidate the queued run
 * @param world what it is judged against
 */
export function givesWayTo(candidate: Entry, world: GiveWayWorld): string | null {
  if (!NEW_WORK.has(startKindOf(candidate)) || !isFilledRun(world.queue, candidate)) return null;
  const others = world.queue.entries.filter((entry) => runOf(entry) !== runOf(candidate));
  for (const entry of others) {
    const words = isFilledRun(world.queue, entry) ? oneAtATime(entry, world) : personsWork({ entry, world });
    if (words !== null) return words;
  }
  return fleetWork(others, world);
}

/** The line of a filled run that waits for another filled one, `entry`, or null when that one does no work on this host and waits for none, as `world` shows it: a run that only waits for a clock or an outside event is not counted. */
function oneAtATime(entry: Entry, world: GiveWayWorld): string | null {
  const isAtWork = world.admitted.has(runOf(entry)) || isUnderWay(entry) || budgetWork({ entry, world }) !== null;
  return isAtWork ? `waits for ${entry.ticket.key}, which the board also queued: one at a time` : null;
}

/** The line of a filled run that gives way to the person's ticket `entry` for what the queue and the budget of `world` show of it, or null. */
function personsWork({ entry, world }: PersonsTicket): string | null {
  const doing = doingOf({ entry, world });
  return doing === null ? null : `gives way to ${entry.ticket.key}, which ${doing}`;
}

/** What the person's `entry` is doing that holds the filled run, by what `world` has of the queue and the budget, or null. A queued ticket that waits on a filled one holds none: the filled ticket it waits on could itself be held by it. */
function doingOf({ entry, world }: PersonsTicket): string | null {
  if (entry.phase === "queued" && !isBehindFilled(world.queue, entry)) return "is queued";
  if (isUnderWay(entry)) return "runs";
  return budgetWork({ entry, world }) ?? (hasPendingFleetJob(entry) ? "waits on a job of the fleet" : null);
}

/** What the run of `entry` holds or waits for of the budget, by the leases (`ledger`) and the `waiting` asks of `world`, or null. */
function budgetWork({ entry, world: { ledger, waiting } }: PersonsTicket): string | null {
  const unit = runUnitName(runOf(entry));
  const lease = ledger.find((each) => each.unit === unit);
  if (lease !== undefined) return `runs "${lease.name}" under the budget`;
  const ask = waiting.find((each) => each.unit === unit);
  return ask === undefined ? null : `waits for cores for "${ask.name}"`;
}

/** Whether `entry` is starting, or running in its slot. */
const isUnderWay = (entry: Entry): boolean => entry.phase === "starting" || (entry.phase === "running" && !isSlotFree(entry));

/** Whether the queued `entry` of `queue` waits on a filled ticket, through any chain of blockers, leaving out those `seen`. */
function isBehindFilled(queue: Queue, entry: Entry, seen: Set<string> = new Set()): boolean {
  return waitsOn(entry, queue.entries).some(({ key }) => {
    const blocker = queue.entries.find(({ ticket }) => ticket.key === key);
    if (blocker === undefined || seen.has(key)) return false;
    seen.add(key);
    return isFilledRun(queue, blocker) || isBehindFilled(queue, blocker, seen);
  });
}

/** The line of a filled run for the leases of the `fleet`: a person's ticket of `others` in the `queue` that one names, or that they are not known. A lease that names no ticket on this board holds nothing. */
function fleetWork(others: readonly Entry[], { queue, fleet }: GiveWayWorld): string | null {
  const held = fleet();
  if ("unread" in held) return `gives way: ${held.unread}`;
  const named = others.find((entry) => !isFilledRun(queue, entry) && held.leases.some(({ holder, label }) => label === entry.ticket.key || holder === entry.ticket.key));
  return named === undefined ? null : `gives way to ${named.ticket.key}, which holds a lease of the fleet`;
}

/**
 * Whether the run of `entry` is live and its current `working` outcome declares a fleet job wait that has not ended (HEY-246).
 * @param entry the run
 */
export function hasPendingFleetJob(entry: Entry): boolean {
  if (!isLive(entry)) return false;
  const ended = new Set((entry.working?.ended ?? []).map(waitKey));
  return (entry.working?.waits ?? []).some((wait) => wait.kind === "fleetJob" && !ended.has(waitKey(wait)));
}
