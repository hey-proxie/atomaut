// @ts-check
/** module: what holds a queued run back from starting, and which urgent runs keep a slot while their reads are waited for. PURE */
import { overlapWait } from "../../board-view/file-holds/overlap-hold.ts";
import { reservedBy } from "../../board-view/file-holds/overlap-reserve.ts";
import { waitsOn } from "../../board-view/pull-status-and-notes/status-and-holds.ts";
import { isStepPaused } from "../../board-view/steps/step-stack.ts";
import { isCiHeld } from "../../ci-spend/hold.ts";
import { hasLoginHold } from "../../claude-account/claude-login.ts";
import type { Entry, Queue } from "../../queue/queue-entries-and-outcomes.ts";
import { logOf } from "../../queue/run-log.ts";
import { isCyclePlanner } from "../../queue/waits/queue-cycle.ts";
import { isPathsUnread, startReadHold } from "../../queue/waits/start-reads.ts";
import { heldRepositoryOf } from "../../repo-holds/holds.ts";
import { hasPriority } from "../../self-queued/after-priority.ts";
import { isAwaitingReadsAfterPlanning } from "../../start-order/awaiting-reads.ts";
import { isAllowanceHolding } from "./allowance-hold.ts";

/** Whether the queued run `entry` of `queue` has a priority and waits at `now` for nothing but the board's own reads of its blockers and plan, none of which has failed. PURE. */
export const isAwaitingOnlyReads = (entry: Entry, queue: Queue, now: number | undefined): boolean =>
  now !== undefined && entry.phase === "queued" && hasPriority(entry) && startReadHold(entry, { now }) !== null && entry.blockersFailure === undefined && entry.pathsFailure === undefined
  && entry.fitWait === undefined && !isHeldByWhatIsKnown(entry, queue) && !isStepPaused(entry) && !isBoardHoldingStarts(queue, now) && isClearOfOverlap(entry, queue);

/** Whether no other run's paths hold the queued `entry` of `queue`, as far as is known: a run whose paths are unread claims its whole repository, so none is asked. PURE. */
const isClearOfOverlap = (entry: Entry, queue: Queue): boolean => {
  if (isPathsUnread(entry)) return true;
  return overlapWait(entry, queue.entries) === null && reservedBy(entry, queue.entries) === null;
};

/** How many slots of `queue` are kept at `now` for urgent runs that have just been planned (HEY-276): none while it is paused, when plans are not read and a keep would last as long as the pause. PURE. */
export const keptSlots = (queue: Queue, now: number): number => (queue.paused ? 0 : queue.entries.filter((entry) => isKeepingSlot(entry, queue, now)).length);

/**
 * Whether the queued run `entry` of `queue` keeps, at `now`, the slot its planner held until its first reads end ({@link isAwaitingReadsAfterPlanning}): nothing else that is known holds it. Overlap is asked only once its plan's paths are read, since a run whose paths are unread
 * claims its whole repository. Without a clock no read is waited for, so none is kept. PURE.
 */
export const isKeepingSlot = (entry: Entry, queue: Queue, now: number | undefined): boolean =>
  now !== undefined && isAwaitingReadsAfterPlanning(entry, logOf(queue, entry.ticket.key)) && !isHeldByWhatIsKnown(entry, queue) && !isStepPaused(entry) && !isBoardHoldingStarts(queue, now)
  && isClearOfOverlap(entry, queue);

/**
 * Whether a queued entry is held back for a reason of its own: its blockers or plan are not known (A11-364), its plan could not be downloaded, a session holds it, a blocker has not let go, the board holds it for its ticket's CI spend (A11-261), or the repository it works in is held (HEY-109). PURE.
 * @param entry the queued run
 * @param queue the board's queue of runs
 * @param now the pool's clock, when it gives one
 */
const isHeldBack = (entry: Entry, queue: Queue, now?: number): boolean =>
  !isCyclePlanner(entry) && isHeldForItsOwnReasons(entry, queue, now);

/**
 * Whether a queued entry is held back for its own reasons ({@link isHeldBack}). The planner's round for a wait cycle (A11-497) has none: it is there because the run it replaced waits on its blockers, and it plans, so it needs neither its blockers nor its plan read. PURE.
 * @param entry the queued run
 * @param queue the board's queue of runs
 * @param now the pool's clock, when it gives one
 */
const isHeldForItsOwnReasons = (entry: Entry, queue: Queue, now?: number): boolean =>
  entry.competing !== undefined || entry.pathsFailure !== undefined || (now !== undefined && startReadHold(entry, { now }) !== null) || isHeldByWhatIsKnown(entry, queue);

/** Whether something already known holds the queued `entry` of `queue`, whatever is still to be read: a session, its ticket's CI spend, a blocker that has not let go, or its held repository. PURE. */
const isHeldByWhatIsKnown = (entry: Entry, queue: Queue): boolean =>
  entry.sessionWait !== undefined || isCiHeld(entry) || waitsOn(entry, queue.entries).length > 0 || heldRepositoryOf(entry, queue) !== undefined;

/** Whether the spent Claude allowance (A11-434) or the host's expired Claude login (HEY-120) holds every start of `queue` at `now` but a talk session's. PURE. */
const isBoardHoldingStarts = (queue: Queue, now: number | undefined): boolean => isAllowanceHolding(queue, now) || hasLoginHold(queue);

/**
 * Whether a queued entry may start on what holds it alone: nothing holds it back, and neither the spent Claude allowance (A11-434) nor the host's expired Claude login (HEY-120) holds it. A talk session is a person at the run's terminal, who
 * can see the limit and act on it, so the allowance holds every start but that one. PURE.
 * @param entry the queued run
 * @param queue the board's queue of runs
 * @param now the pool's clock, when it gives one
 */
export const isStartable = (entry: Entry, queue: Queue, now: number | undefined): boolean =>
  entry.phase === "queued" && (entry.talk === true || !isStepPaused(entry)) && !isHeldBack(entry, queue, now) && (entry.talk === true || !isBoardHoldingStarts(queue, now));
