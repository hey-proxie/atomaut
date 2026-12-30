/** Which finished runs the board watches for feedback, brings up to date with their base, or leaves alone. */
import { CONCLUDED, openPulls, RESULT_KINDS, type ViewEntry } from "../view-types-and-filters.ts";
import { isParked } from "../waits/crashed-blockers.ts";
import { workStatus } from "./status-and-holds.ts";

/**
 * Whether the board resumes a run's worker when one of its pull requests conflicts with its base: a run {@link isWatched} is, and so is a
 * finished run with a pull request still open that is not a result, concluded or stopped. That is a run parked on a question (`needs-human`), one
 * that ended with no outcome or crashed, or one that handed its ticket back: the worker can clear a conflict itself, so the board does not wait on a
 * person. A run the tracker completed or canceled is left alone, and so is one whose pull requests all merged or closed.
 * A run the planner marked as waiting on a ticket gets its round when that ticket's pull request merges, not from the feedback it waits out.
 * @param entry the run
 */
export function doesResumeOnConflict(entry: ViewEntry): boolean {
  if (entry.waitingOnTicket !== undefined) return false;
  if (isWatched(entry)) return true;
  const kind = entry.outcome?.kind ?? "";
  const status = workStatus(entry);
  return entry.phase === "finished" && openPulls(entry).length > 0 && !RESULT_KINDS.has(kind) && !CONCLUDED.has(kind) && kind !== "stopped"
    && status !== "completed" && status !== "cancelled";
}

/**
 * Whether the board watches a run's pull requests for new feedback: it is Ready to merge or Published, a reviewed run still waiting on its review or its checks (it is read again until
 * it merges, or it could never become ready), or a ready-pr run waiting for review (opened ready on a machine with `tickets.drafts: false`, with no Approve to come). It holds no workspace, and has a
 * pull request still open. Merged or closed pull requests are never watched.
 * @param entry the run
 */
export function isWatched(entry: ViewEntry): boolean {
  const status = workStatus(entry);
  const isWaitingReady = (status === "awaiting-review" || status === "not-merging") && (entry.outcome?.kind === "ready-pr" || entry.outcome?.kind === "reviewed");
  return (status === "ready-to-merge" || status === "published" || isWaitingReady) && !isParked(entry) && openPulls(entry).length > 0;
}

/**
 * Whether the tracker settled the run's ticket: completed, canceled or marked a duplicate. A ticket it completed while a later step is open still reads Needs you ({@link isCompletedEarly}), so the status alone does not say it.
 * @param entry the run
 */
const isTrackerSettled = (entry: ViewEntry): boolean => ["completed", "canceled", "duplicate"].includes(entry.trackerState ?? "");

/**
 * Whether the board brings a finished run's open pull requests up to date with their base ({@link mergeBaseInto} in `pool-base-merge.ts`): every finished run with a pull request still open, whatever its status, Needs you included, since a
 * conflict rots just as well on a run waiting for a person. The runs {@link leftAlone} names are not, as {@link doesResumeOnConflict} leaves them. Whether a worker is woken for the conflict is that function's.
 * @param entry the run
 */
export function doesMergeBase(entry: ViewEntry): boolean {
  return entry.phase === "finished" && openPulls(entry).length > 0 && !leftAlone(entry);
}

/**
 * Whether the board writes nothing into the branch of the run `entry` any more: the run concluded with nothing more to do, a person stopped it, or the tracker settled its ticket. PURE.
 */
export function leftAlone(entry: ViewEntry): boolean {
  const kind = entry.outcome?.kind ?? "";
  return CONCLUDED.has(kind) || kind === "stopped" || isTrackerSettled(entry);
}
