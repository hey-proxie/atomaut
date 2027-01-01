// @ts-check
/**
 * The starts of the short runs, as the pool's `fill` asks for them (HEY-284): the due ones before the ticket runs choose, and the other publish, new-ticket and check runs after them. How each run opens is the pool's, given as
 * {@link Starters}.
 */
import { withoutKeys } from "../../lib/values/without-keys.ts";
import { startsAfterLoginCheck } from "../claude-account/claude-login-hold.ts";
import { fitGate, waitKept } from "../host-pressure/pool-fit.ts";
import { PUBLISH_KEYS, roleRunKeys } from "../host-pressure/run-keys.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import type { Entry, Queue } from "../queue/queue-entries-and-outcomes.ts";
import { placesFreeForPerson, slotsHeld } from "../queue/queue-transitions.ts";
import { writerOf } from "../queue-store/queue.ts";
import { keptSlots } from "../queue-store/queue/held-back.ts";
import { writerRole } from "./roles.ts";
import type { DueShortRuns, Leftover, Offering, PreflightAnswer, Starters } from "./start.types.ts";
import { readyDecidingRound, shortRunTurns } from "./turn.ts";
import type { ShortRunTurn } from "./turn.types.ts";


/**
 * The due short runs of the pool `ctx` at `at`, in their order.
 * @param context the pool's context
 */
const dueTurns = (context: PoolContext, at: number): ShortRunTurn[] => shortRunTurns(context.store.get(), at).filter((turn) => turn.due);


/**
 * What the ticket pass of `ctx` is left when no due short run can be offered a slot at `at`, or null when one can. The pass then goes on to choose with no wait, so no read made beside it changes what it was decided on.
 * @param context the pool's context
 */
export function nothingToOffer(context: PoolContext, at: number): DueShortRuns | null {
  const isOffering = hasFreeSlot(context.store.get(), at) && dueTurns(context, at).length > 0;
  return isOffering ? null : { opening: [], deciders: [], unfit: new Map(), preflight: undefined };
}

/**
 * Give each free slot of `ctx` at `at` to the due short runs, in their order, opening them with `starters`. A publish, new-ticket or check run is recorded as starting and opens at once; a deciding round takes its slot here and opens with
 * the ticket runs, which record it. One that does not fit the host is passed over, and its slot goes to the next. The login is read first, and the preflight when a deciding round is due, so neither a held check run nor a held
 * round takes a slot.
 * @param context the pool's context
 */
export async function startDueShortRuns(context: PoolContext, at: number, starters: Starters): Promise<DueShortRuns> {
  const preflight = await askedForDue(context, at, starters);
  const offering: Offering = { ctx: context, at, starters, preflight, gate: fitGate(context), opening: [], deciders: [] };
  offerSlots(offering);
  return { opening: offering.opening, deciders: offering.deciders, unfit: offering.gate.waiting, preflight };
}

/** Whether `queue` has a slot at `at` for a due short run, that no urgent run keeps (HEY-276). A run above the limit takes none of theirs (HEY-679). PURE. */
const hasFreeSlot = (queue: Queue, at: number): boolean => placesFreeForPerson(queue) > keptSlots(queue, at);

/** Whether `queue` has a slot at `at` for a short run that is not due: none that a live run holds or an urgent run keeps. PURE. */
const hasSpareSlot = (queue: Queue, at: number): boolean => slotsHeld(queue) + keptSlots(queue, at) < queue.max;

/** Offer the due short runs of the `offering` their slots, until none is free. A stopping instance offers none. */
function offerSlots(offering: Offering): void {
  const { ctx, at } = offering;
  const due = ctx.fillState.isStopping() ? [] : dueTurns(ctx, at);
  for (const turn of due) {
    if (!offerSlot(offering, turn)) break;
  }
}

/** Offer the short run of `turn` a slot in the `offering`; false when no slot is free. */
function offerSlot(offering: Offering, turn: ShortRunTurn): boolean {
  const { ctx, at, starters, deciders, opening } = offering;
  const queue = withStarting(ctx.store.get(), deciders);
  if (!hasFreeSlot(queue, at)) return false;
  if (turn.kind === "decide") takeForRound(offering, queue, turn.id);
  else opening.push(...startBoardRun(ctx, turn, starters));
  return true;
}

/**
 * Take a slot of an offering for the deciding round of ticket `key` on `queue` at `at`, adding it to `deciders`, unless the `preflight` or something of the queue holds it, the `gate` says it does not fit the host, or its run is being
 * removed or its branch merged in the pool `ctx`, when it would not open this pass.
 */
function takeForRound({ ctx, at, preflight, gate, deciders }: Offering, queue: Queue, key: string): void {
  if (preflight?.hold || ctx.removing.has(key) || ctx.rebasing.has(key)) return;
  const round = readyDecidingRound(queue, key, at);
  if (round !== null && gate.fits(round)) deciders.push(withoutKeys(round, "aboveLimit"));
}

/** `queue` with the deciding rounds `deciders` as they are once their start is recorded, so each holds its slot and its files against what is chosen after it. PURE. */
export function withStarting(queue: Queue, deciders: readonly Entry[]): Queue {
  const keys = new Set(deciders.map(({ ticket }) => ticket.key));
  return keys.size === 0 ? queue : { ...queue, entries: queue.entries.map((entry) => (keys.has(entry.ticket.key) ? { ...entry, phase: "starting" } : entry)) };
}

/**
 * Read what holds a due short run of `ctx` before any takes a slot: the login, and, with a deciding round due at `at`, the `preflight` of the starters. Answers what the preflight said, or undefined when it was not asked.
 * @param context the pool's context
 */
async function askedForDue(context: PoolContext, at: number, { preflight }: Starters): Promise<PreflightAnswer | undefined> {
  const due = await startsAfterLoginCheck(context, () => dueTurns(context, at));
  const asks = context.settings.preflight.length > 0 && due.some(({ kind }) => kind === "decide");
  return asks ? { hold: await preflight(context) } : undefined;
}

/**
 * Start the publish, new-ticket or check run of `turn` with `starters` when it fits the host of `ctx` (HEY-143): the start under way, or none.
 * @param context the pool's context
 */
function startBoardRun(context: PoolContext, turn: ShortRunTurn, starters: Starters): Promise<void>[] {
  if (turn.kind === "publish") return waitKept(context, turn.name, { role: "publish", keys: PUBLISH_KEYS }) === null ? [starters.publish(context)] : [];
  const writer = writerOf(context.store.get(), turn.id);
  if (writer === undefined) return [];
  const role = writerRole(writer);
  return waitKept(context, turn.name, { role, keys: roleRunKeys(role) }) === null ? [starters.writer(context, writer)] : [];
}

/**
 * Start, with `starters`, what the pass of `ctx` at `at` has a slot left for after the ticket runs: each publish, new-ticket or check run that became due while the pass ran, and one that is not due. Each fits the host and leaves an urgent
 * run the slot its planner held (HEY-276).
 * @param context the pool's context
 */
export async function startWaitingRuns(context: PoolContext, at: number, starters: Starters): Promise<void> {
  const leftover: Leftover = { ctx: context, at, starters, opening: [], notDue: [] };
  const boardRuns = shortRunTurns(context.store.get(), at).filter(isBoardRunFree);
  for (const turn of boardRuns) offerLeftover(leftover, turn);
  await context.looks.beside(Promise.all(leftover.opening));
}


/** Start the run of `turn` in a slot left in the pool `ctx` at `at`, when one is free for it, with `starters`, adding it to `opening`: any due one, and one that is not due, kept in `notDue`. */
function offerLeftover({ ctx, at, starters, opening, notDue }: Leftover, turn: ShortRunTurn): void {
  const isShut = ctx.fillState.isStopping() || !(turn.due ? hasFreeSlot : hasSpareSlot)(ctx.store.get(), at) || (!turn.due && notDue.length > 0);
  if (isShut) return;
  const started = startBoardRun(ctx, turn, starters);
  opening.push(...started);
  if (!turn.due && started.length > 0) notDue.push(turn);
}

/** Whether `turn` is a publish, new-ticket or check run that nothing holds. PURE. */
const isBoardRunFree = (turn: ShortRunTurn): boolean => turn.kind !== "decide" && turn.hold === null;
