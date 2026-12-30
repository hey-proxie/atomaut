// @ts-check
/** Where a run stands for the base merge: whether it holds a workspace, is still looked at, and may take a conflict round. */
import { CONCLUDED, openPulls } from "../../board-view/view-types-and-filters.ts";
import { isParked } from "../../board-view/waits/crashed-blockers.ts";
import type { Entry } from "../../queue/queue-entries-and-outcomes.ts";
import { SETTLED } from "../../queue/queue-entries-and-outcomes.ts";

/**
 * Whether a worker holds a workspace in the run, or is starting one. PURE.
 * @param entry the run's board entry
 */
export const hasWorkspace = (entry: Entry): boolean => entry.workspace !== undefined || entry.phase === "starting" || entry.phase === "running";

/**
 * Whether the pull request is one of the run's own, the ones its outcome or round names. PURE.
 * @param entry the run's board entry
 * @param url the pull request's address
 */
export const doesOwnPull = (entry: Entry, url: string): boolean => entry.phase === "finished" && openPulls(entry).some((pull) => pull.url === url);

/**
 * Whether a finished run ended with nothing more to do, or was stopped by a person: it is not woken for a pull request its outcome does not name. PURE.
 * @param entry the run's board entry
 */
const isConcluded = (entry: Entry): boolean => CONCLUDED.has(entry.outcome?.kind ?? "") || entry.outcome?.kind === "stopped";

/**
 * Whether `entry` is still a run whose kept pull requests are looked at: it is on the queue, the tracker has not settled its ticket, and it holds a workspace or may take a round.
 * @param entry the run's board entry, when it is on the queue
 */
export const isStillKept = (entry: Entry | undefined): entry is Entry => entry !== undefined && !SETTLED.has(entry.trackerState ?? "") && doesLookAtKept(entry);

/**
 * Whether a run's kept pull requests are looked at: a run that holds a workspace has them recorded as waiting, and one that may take a round has them answered. A talk session and a round already queued read nothing.
 * @param entry the run's board entry
 */
export const doesLookAtKept = (entry: Entry): boolean => hasWorkspace(entry) || doesTakeRound(entry);

/**
 * Whether the board may start a conflict round on `entry` for a pull request its outcome does not name: it is queued as a fresh run (not a round already, not a talk session), or it is finished with no workspace open, and not concluded.
 * @param entry the run's board entry
 */
export function doesTakeRound(entry: Entry): boolean {
  if (SETTLED.has(entry.trackerState ?? "")) return false;
  if (entry.phase === "queued") return entry.review === undefined && entry.talk !== true;
  return entry.phase === "finished" && !isParked(entry) && !isConcluded(entry);
}
