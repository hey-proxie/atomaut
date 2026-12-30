// @ts-check
/**
 * module: which run may keep the slot its planner held (HEY-276) -- PURE
 *
 * A RUN THAT ENDS ITS PLANNING CANNOT START IN THE PASS THAT FREES ITS SLOT: its plan's paths and its blockers are read again first, beside the pass. An urgent run lost the slot to a lower-priority one in those seconds. It is worked out
 * from the queue and never stored, so it cannot outlive its reason or a restart. Each read has a timeout and records its failure, which ends the keep.
 */
import type { Entry } from "../queue/queue-entries-and-outcomes.ts";
import type { RunEvent } from "../queue/run-log.types.ts";
import { isPathsUnread } from "../queue/waits/start-reads.ts";
import { isTicketUrgent } from "./order.ts";

/**
 * Whether the queued run `entry` has an urgent ticket, has just been planned, and waits only for the first reads after its planning, neither of which has failed. A review round, a talk session, a later step and a run queued again after it
 * had started, as its `log` tells, are none of these. PURE.
 */
export function isAwaitingReadsAfterPlanning(entry: Entry, log: readonly RunEvent[]): boolean {
  const isPlannedWork = entry.phase === "queued" && entry.planned === true && entry.plan === undefined && entry.review === undefined && entry.talk !== true;
  const isUnread = entry.blockersReadAt === undefined || isPathsUnread(entry);
  const hasFailed = entry.blockersFailure !== undefined || entry.pathsFailure !== undefined;
  return isPlannedWork && isTicketUrgent(entry) && isUnread && !hasFailed && hasJustBeenPlanned(log);
}

/** The events that say where a run is: planned, or past it, started or ended since. */
const MILESTONES: ReadonlySet<string> = new Set(["planned", "started", "finished"]);

/** Whether the last thing the run of `log` did was to be planned: it has neither started nor ended since. PURE. */
const hasJustBeenPlanned = (log: readonly RunEvent[]): boolean => log.findLast(({ kind }) => MILESTONES.has(kind))?.kind === "planned";
