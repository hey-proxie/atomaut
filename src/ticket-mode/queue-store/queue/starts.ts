// @ts-check
/** module: which queued runs start now: the free slots offered to them in start order. PURE */
import { withoutKeys } from "../../../lib/values/without-keys.ts";
import { overlapWait } from "../../board-view/file-holds/overlap-hold.ts";
import { reservedBy } from "../../board-view/file-holds/overlap-reserve.ts";
import { overlapRecordOf, overlapStackOf } from "../../board-view/file-holds/overlap-stack.ts";
import { isOnOpenPull, isOpenPullRound } from "../../board-view/pull-reviews/open-pull-rounds.ts";
import { keysWithStackAbove } from "../../board-view/steps/stack-wait.ts";
import type { Entry, Queue } from "../../queue/queue-entries-and-outcomes.ts";
import { isLive } from "../../queue/queue-entries-and-outcomes.ts";
import { runOf, slotsHeld } from "../../queue/queue-transitions.ts";
import { afterPriority, isSelfQueuedFinding } from "../../self-queued/after-priority.ts";
import { shortRunTurns } from "../../short-run-turn/turn.ts";
import { inStartOrder } from "../../start-order/order.ts";
import { isPassedOver } from "../passed-over.ts";
import type { LimitMark, Offer, Offering, StartGiven, StartWalk, WalkReading } from "../queue.types.ts";
import { isAwaitingOnlyReads, isKeepingSlot, isStartable } from "./held-back.ts";

/**
 * The queued entries to start now, in queue order: none while the queue is paused or the `load` given is past the `cores` (exactly equal does not refuse),
 * and otherwise as many as the free slots allow, or, with none free, one round on an open pull request above the limit ({@link walkAboveLimit}). An entry still waiting on a blocker, or on a path another run holds
 * ({@link overlapWait}), or is held back by the reservation of an older run that has waited on overlap for long ({@link reservedBy}, A11-556), is passed over, and holds no slot. So is one whose plan could not be downloaded (`pathsFailure`): it takes no slot another
 * run could use (A11-125). And so is a review round or talk session that a working agent's session holds back (`sessionWait`, A11-154). A batch is one run, so its tickets take one slot between them, live or starting.
 * An entry this call starts holds its paths against the entries after it, as a live run would, so overlapping runs never start in the same pass: the later one waits for the first to push a branch, and is stacked on it in a later pass.
 * OVERLAP MEANS STACK, NOT WAIT (A11-374): a queued run that overlaps a run it can stack on is not passed over. It is returned with the run it stacks on as its `overlapStack`, and starts on that run's branch.
 * A run whose blockers or plan paths are not known holds back like the rest, and takes no slot (A11-364), but for a Decisions round, which needs no blockers read (HEY-135): `startReadHold` says which (never read; or read longer ago than `BLOCKERS_MAX_AGE_MS` before `now`), so a run left unread never
 * takes a slot from one that can start. So is every run but a talk session while the Claude allowance is spent until a reset still ahead of `now` ({@link isAllowanceHolding}, A11-434), or while the host's Claude login is expired ({@link hasLoginHold}, HEY-120). The pool gives `now`; without it nothing about what was read is judged, and a run is held back for the other reasons alone.
 * A STEP STACKED ON THE OPEN PULL REQUEST OF THE STEP BELOW IT IS PAUSED while that pull request reads changes requested at its head (A11-557, {@link stepPaused}): it, and the next round of a run that has started, is passed over and holds no slot, until the head no longer reads so. A talk session is a person's, and is not held. A worker already running is not stopped.
 * A RUN THAT DOES NOT FIT THE HOST IS PASSED OVER (HEY-143): `fits`, asked once for a run that everything else lets start, says so. It takes no slot and holds no path, so a smaller run behind it may start.
 * ROOM IS KEPT FOR A ROUND ON AN OPEN PULL REQUEST (HEY-450): once one that is ready to start does not fit, no new work after it in the order starts in this pass (`passed-over.ts`, {@link isPassedOver}), talk
 * sessions aside, so smaller new work cannot take the memory the round waits for. It is worked out in each pass and not stored.
 * THE FREE SLOTS GO BY PRIORITY (HEY-276): the runs are offered them in the order of {@link inStartOrder}, and an urgent run that has just been planned keeps its planner's slot until its first reads end ({@link isKeepingSlot}).
 * A FINDING THE BOARD QUEUED STARTS AFTER EVERY RUN WITH A PRIORITY (HEY-324, `self-queued/after-priority.ts`), and not while one of those waits only for its first reads.
 * A STACK IS A PRIORITY WITHIN ONE LEVEL (A11-370): a queued run whose pull request has another stacked on it ({@link keysWithStackAbove}) starts before the other queued runs of its level and model, since that run is waiting for it.
 * THE BOARD GIVES THE HELD LOAD (HEY-451): that of `heldLoadAfter` (`host-pressure/state.ts`), which is not past the cores while a fresh look shows that the processors are not full.
 * The chosen runs come back in queue order, since the caller starts a batch under its first member, and that is the queue's order, not the start order.
 * @param queue the board's queue of runs
 * @param given the host's load and cores, the pool's clock when it gives one, and whether a run fits the host
 * @param given.load the host's load
 * @param given.cores the host's number of cores
 * @param given.now the pool's clock, when it gives one
 * @param given.fits whether a run fits the host, asked once for a run that everything else lets start
 */
export function nextStarts(queue: Queue, given: StartGiven): Entry[] {
  const { load, cores, now, fits = () => true } = given;
  if (queue.paused || load > cores) return [];
  const free = queue.max - slotsHeld(queue);
  const { walked, kept, stacks } = free > 0 ? walkStarts(queue, { free, now, fits }) : walkAboveLimit(queue, { now, fits });
  const mark: LimitMark = free > 0 ? {} : { aboveLimit: true };
  const started = new Set(walked.filter((entry) => !kept.has(entry)));
  return queue.entries.filter((entry) => started.has(entry)).map((entry) => asChosen(entry, stacks, mark));
}

/**
 * The queued entry as a pass starts it, with the mark of an earlier start dropped.
 * @param entry the run that starts
 * @param stacks the overlap stack of each run that starts on one, by key
 * @param mark what marks a run of this pass that starts above the limit
 */
function asChosen(entry: Entry, stacks: StartWalk["stacks"], mark: LimitMark): Entry {
  const chosen = { ...withoutKeys(entry, "aboveLimit"), ...mark };
  return stacks.has(entry.ticket.key) ? { ...chosen, overlapStack: stacks.get(entry.ticket.key) } : chosen;
}

/**
 * What a walk comes to when every place is taken (HEY-679): the first round on an open pull request that may start and fits the host takes one place above the limit, unless a run that started there still holds it. A talk session, a plan's next
 * step and new work never do. A PERSON KEEPS THEIR TURN: while a due short run waits, or a talk session is ahead of every round in the order, no round starts above the limit, so the next place that comes free is theirs. PURE.
 * @param queue the board's queue of runs
 * @param reading the pool's clock and whether a run fits the host
 */
function walkAboveLimit(queue: Queue, { now, fits }: Omit<WalkReading, "free">): StartWalk {
  const free = isExtraPlaceTaken(queue) || isShortRunDue(queue, now) ? 0 : 1;
  const walk = walkStarts(queue, { free, now, fits: (entry) => entry.talk === true || fits(entry), only: isOnOpenPull });
  return { ...walk, walked: walk.walked.filter(isOpenPullRound) };
}

/** Whether a short run of `queue` has waited long enough at `now` to take the next free place (HEY-284). Without a clock none has. PURE. */
const isShortRunDue = (queue: Queue, now: number | undefined): boolean => now !== undefined && shortRunTurns(queue, now).some(({ due }) => due);

/** Whether the one place above the limit of `queue` is in use: a run that started there is live, and more places are held than the limit. PURE. */
const isExtraPlaceTaken = (queue: Queue): boolean => slotsHeld(queue) > queue.max && queue.entries.some((entry) => entry.aboveLimit === true && isLive(entry));

/**
 * Offer the free slots of `reading` to the queued runs of `queue` in start order (HEY-276, `start-order/order.ts`), as {@link nextStarts} says which may take one. An urgent run that has just been planned takes its slot in its turn and is
 * `kept`, not started ({@link isKeepingSlot}), so no run after it in the order has that slot. PURE.
 */
export function walkStarts(queue: Queue, reading: WalkReading): StartWalk {
  const { now } = reading;
  const kept = new Set(queue.entries.filter((entry) => isKeepingSlot(entry, queue, now)));
  const ready = new Set(queue.entries.filter((entry) => isStartable(entry, queue, now)));
  const offering = { queue, now, kept, ready };
  const ordered = afterPriority(inStartOrder(queue.entries, { now, ready }), queue);
  const { walked, stacks } = offerSlots(reading.only === undefined ? ordered : ordered.filter(reading.only), offering, reading);
  return { walked, kept, ready, stacked: keysWithStackAbove(queue.entries), stacks };
}

/** Offer the `free` slots to the runs of `ordered` in turn, from `queue` at `now`: those `ready` that take one or have one `kept` and `fits` the host, and the overlap stack of each that starts on one. */
function offerSlots(ordered: readonly Entry[], { queue, now, kept, ready }: Offering, { free, fits }: WalkReading): Pick<StartWalk, "walked" | "stacks"> {
  const offer: Offer = { queue, now, kept, ready, free, fits, runs: new Set<string>(), unfit: new Set<string>(), roomFor: new Set<string>(), walked: [], stacks: new Map<string, Entry["overlapStack"]>(), awaited: queue.entries.some((entry) => isAwaitingOnlyReads(entry, queue, now)) };
  for (const entry of ordered) {
    if (hasSlot(offer, entry) && isKeptOrCanStart(offer, entry)) takeSlot(offer, entry);
  }
  return { walked: offer.walked, stacks: offer.stacks };
}

function hasSlot(offer: Offer, entry: Entry): boolean {
  return offer.runs.has(runOf(entry)) || offer.runs.size < offer.free;
}

function isKeptOrCanStart(offer: Offer, entry: Entry): boolean {
  return offer.kept.has(entry) || canStart(offer, entry);
}

function takeSlot(offer: Offer, entry: Entry): void {
  offer.walked.push(entry);
  offer.runs.add(runOf(entry));
}

function canStart(offer: Offer, entry: Entry): boolean {
  const waitsForPriority = offer.awaited && isSelfQueuedFinding(entry, offer.queue);
  if (waitsForPriority || !offer.ready.has(entry)) return false;
  const holders = [...offer.queue.entries, ...offer.walked.filter((taken) => !offer.kept.has(taken)).map(asStarting)];
  if (overlapWait(entry, holders) !== null || reservedBy(entry, holders) !== null || isPassedOver(offer, entry)) return false;
  recordStackOf(offer, entry, holders);
  return true;
}

function recordStackOf(offer: Offer, entry: Entry, holders: Entry[]): void {
  const stack = overlapStackOf(entry, holders);
  if (stack !== null) offer.stacks.set(entry.ticket.key, overlapRecordOf(stack));
}

/**
 * The entry as it is once a start is recorded: starting, so it holds what a live run holds.
 * @param entry the queued run
 */
const asStarting = (entry: Entry): Entry => ({ ...entry, phase: "starting" });
