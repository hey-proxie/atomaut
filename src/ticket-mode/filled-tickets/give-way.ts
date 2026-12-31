// @ts-check
/**
 * What a filled ticket's start gives way to (HEY-523, HEY-572): only what it would take from a ticket a person queued, which is cores or memory that ticket now waits for, or a place it could take now. Filled runs also hold at most
 * half of the places, and a further one leaves a place free for a person (HEY-632); the cores and memory it leaves are `pool-fit.ts`'s. A round, a Decisions round, a talk session and an interrupted run are no new work, and start as before. What a filled run may not take of the fleet's boxes is `box-ask.ts`'s. PURE.
 */
import { roundKeptFor } from "../board-view/pull-reviews/open-pull-rounds.ts";
import { isHeldOnFiles } from "../board-view/pull-status-and-notes/status-and-holds.ts";
import type { Wait } from "../host-pressure/pool-fit.types.ts";
import { isShortOfMemoryWords } from "../jobserver/budget.ts";
import { type Entry, isLive, type Queue } from "../queue/queue-entries-and-outcomes.ts";
import { runOf, slotsHeld } from "../queue/queue-transitions.ts";
import { isSlotFree } from "../queue/waits/slot-free-wait.ts";
import { isStartable } from "../queue-store/queue/held-back.ts";
import { runUnitName } from "../run-scope/scope.ts";
import { startKindOf } from "../start-order/order.ts";
import type { StartKind } from "../start-order/order.types.ts";
import { pendingWaitsOf } from "./box-ask.ts";
import { remembered } from "./filled.ts";
import type { FilledAsked, GiveWayPass, GiveWayWorld, HasPlace, IsFilled, LineOf, Short } from "./give-way.types.ts";

/** The starts that are new work. */
const NEW_WORK: ReadonlySet<StartKind> = new Set(["first", "planned", "step"]);

/** The phases of a ticket that waits to start or does work; a finished or parked one is looked at only for what the budget shows of it. */
const AT_HAND: ReadonlySet<Entry["phase"]> = new Set(["queued", "starting", "running"]);

/**
 * Whether the start of `candidate` is one that may give way at all: new work of a filled run.
 * @param candidate the queued run
 * @param isFilled whether a run is filled
 */
export const isNewFilledStart = (candidate: Entry, isFilled: IsFilled): boolean => NEW_WORK.has(startKindOf(candidate)) && isFilled(candidate);

/**
 * Whether a queued ticket of `queue` could take a place at `now`: nothing but its turn holds it, neither a hold of its own nor the room kept for a round that did not fit (HEY-450).
 * @param queue the queue the ticket is in
 * @param now the pool's clock
 */
export const placeCheckOf = (queue: Queue, now: number): HasPlace => (entry) => isStartable(entry, queue, now) && !isHeldOnFiles(entry, queue.entries) && roundKeptFor(entry, queue.entries) === null;

/** How many places a filled run needs free to start beside another: its own, and one that a person's ticket takes without a wait. */
const PLACES_BESIDE_ANOTHER = 2;

const EITHER = new Intl.ListFormat("en-GB", { type: "disjunction" });

/**
 * One reading of the whole queue, which answers each filled start of a pass: what that start gives way to, in the words of its card, or null when it may go on to be asked whether the host has room. A waiting command or start is named
 * first, the first in queue order, so the line does not change at each pass; a ticket that only could take a place is asked about last, and at most once. PURE, but for the answers it remembers.
 * @param world what the starts are judged against
 */
export function giveWayReading(world: GiveWayWorld): LineOf {
  const pass = passOf(world);
  return (candidate) => {
    if (!isNewFilledStart(candidate, world.isFilled)) return null;
    const others = pass.near.filter((entry) => runOf(entry) !== runOf(candidate));
    return firstLine(others, (entry) => (world.isFilled(entry) ? null : waitingFor(entry, pass)))
      ?? firstLine(others, (entry) => wantingAPlace(entry, pass))
      ?? besideFilled(candidate, pass);
  };
}

/** The first line `lineOf` gives for one of `entries`, or null. */
function firstLine(entries: readonly Entry[], lineOf: LineOf): string | null {
  for (const entry of entries) {
    const line = lineOf(entry);
    if (line !== null) return line;
  }
  return null;
}

/** What one pass keeps of `world`: the budget's leases and waiting asks by unit, the tickets that can hold a start, and the places asked about. */
function passOf(world: GiveWayWorld): GiveWayPass {
  const leases = new Set(world.ledger.flatMap(({ unit }) => (unit === null ? [] : [unit])));
  const asks = new Map(world.waiting.toReversed().map((ask) => [ask.unit, ask]));
  const isNear = (entry: Entry): boolean => AT_HAND.has(entry.phase) || leases.has(runUnitName(runOf(entry))) || asks.has(runUnitName(runOf(entry)));
  return { world, leases, asks, near: world.queue.entries.filter(isNear), places: new Map() };
}

/** The line of the filled `candidate` that the other filled runs of the `pass` hold back: they hold all the places they may, or the last free one is a person's. The first filled run is never held. */
function besideFilled(candidate: Entry, pass: GiveWayPass): string | null {
  const holding = filledHolding(candidate, pass.near, pass.world);
  if (holding.length === 0) return null;
  const { max } = pass.world.queue;
  const limit = Math.max(1, Math.floor(max / 2));
  if (holding.length >= limit) {
    const keys = EITHER.format(holding.map(({ ticket }) => ticket.key));
    return `waits for ${keys} to end: tickets the board queued hold ${holding.length} of ${max} place${max === 1 ? "" : "s"}, and may hold ${limit}`;
  }
  return freePlaces(candidate, pass.world) < PLACES_BESIDE_ANOTHER ? "waits for a second free place: the last one is kept for a person's ticket" : null;
}

/**
 * The other filled runs that hold a place beside `candidate`, the first ticket of each, in the order of `entries`: starting, running in its slot, or admitted earlier in the pass. A batch is one run.
 * @param candidate the run being judged, which does not count itself
 * @param entries the queue's tickets
 * @param filled whether a run is filled, and what the pass has asked so far
 */
export function filledHolding(candidate: Entry, entries: readonly Entry[], filled: FilledAsked): Entry[] {
  const { isFilled, asked } = filled;
  const holding = entries.filter((entry) => runOf(entry) !== runOf(candidate) && (asked.get(runOf(entry)) === null || isUnderWay(entry)) && isFilled(entry));
  return Map.groupBy(holding, runOf).values().map(([first]) => first).toArray();
}

/** The places of the `queue` that no live run holds, the pass, by what it has `asked`, has not given to a run other than `candidate`'s, and that are not among those `kept` for runs just planned. */
function freePlaces(candidate: Entry, { queue, asked, kept }: GiveWayWorld): number {
  const live = new Set(queue.entries.filter(isLive).map(runOf));
  const admitted = [...asked].filter(([run, wait]) => wait === null && run !== runOf(candidate) && !live.has(run));
  return queue.max - slotsHeld(queue) - admitted.length - kept;
}

/** The line of a filled run that gives way to the person's `entry` for the cores or memory `pass` shows it waits for, or null. */
function waitingFor(entry: Entry, pass: GiveWayPass): string | null {
  const ask = pass.asks.get(runUnitName(runOf(entry)));
  if (ask !== undefined) return `gives way to ${entry.ticket.key}, which waits for ${isShortOfMemoryWords(ask.reason) ? "memory" : "cores"} for "${ask.name}"`;
  const short = startShortOf(entry, pass);
  return short === null ? null : `gives way to ${entry.ticket.key}, which waits for ${short} to start`;
}

/** What the start of the queued `entry` was refused for, in this `pass` when it was asked, else in the last one while it could still start; null when it was admitted, or nothing names cores or memory. */
function startShortOf(entry: Entry, pass: GiveWayPass): Short | null {
  if (entry.phase !== "queued") return null;
  const run = runOf(entry);
  if (pass.world.asked.has(run)) return shortOf(pass.world.asked.get(run) ?? undefined);
  const short = shortOf(entry.fitWait);
  return short !== null && hasAPlace(entry, pass) ? short : null;
}

/** What `wait` says the host is short of, or null: a wait that gives way, or is for the disk or nothing named, is for neither. */
function shortOf(wait: Readonly<Pick<Wait, "on" | "givesWay">> | undefined): Short | null {
  if (wait?.givesWay === true) return null;
  if (wait?.on === "load") return "cores";
  return wait?.on === "memory" ? "memory" : null;
}

/** The line of a filled run that gives way to the person's `entry` for the place it could take, or null. One this `pass` has admitted or refused has had its turn. */
function wantingAPlace(entry: Entry, pass: GiveWayPass): string | null {
  const { world } = pass;
  if (entry.phase !== "queued" || world.asked.has(runOf(entry)) || world.isFilled(entry)) return null;
  return hasAPlace(entry, pass) ? `gives way to ${entry.ticket.key}, which waits for a place to start` : null;
}

/** Whether the queued `entry` could take a place, asked once in the `pass`. */
const hasAPlace = (entry: Entry, pass: GiveWayPass): boolean => remembered(pass.places, entry.ticket.key, () => pass.world.canPlace(entry));

/** Whether `entry` is starting, or running in its slot. */
const isUnderWay = (entry: Entry): boolean => entry.phase === "starting" || (entry.phase === "running" && !isSlotFree(entry));

/**
 * Whether the run of `entry` is live and its current `working` outcome declares a fleet job wait that has not ended (HEY-246).
 * @param entry the run
 */
export const hasPendingFleetJob = (entry: Entry): boolean => isLive(entry) && pendingWaitsOf(entry).some((wait) => wait.kind === "fleetJob");
