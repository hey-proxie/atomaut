// @ts-check
/** Why a person's Respond cannot act on a run. Pure: it does no I/O. */
import { isCompletedWithPartialOpen } from "../../board-view/pull-requests/pull-settled.ts";
import { CONCLUDED, openPulls, type ViewEntry } from "../../board-view/view-types-and-filters.ts";
import { type PullRequest, SETTLED } from "../queue-entries-and-outcomes.ts";
import { queueToContinue } from "../steps/queue-next-step.ts";

/**
 * Why a person's Respond cannot act on `entry`, or null when it can: the run is not on the board, is not finished, has a round queued already, its
 * tracker has canceled the ticket, or completed it on a run that is not a partial one with a pull request open ({@link isCompletedWithPartialOpen}), or it has no pull request open, on the board's record or on `found`. A parked run is not refused here: the pool closes its workspace first.
 * @param key the run's key
 * @param entry the run's board entry, when it is on the board
 * @param found the pull requests found alongside the board's record
 */
export function respondRefusal(key: string, entry: ViewEntry | undefined, found: readonly PullRequest[]): string | null {
  if (entry === undefined) return `${key} is not on the board`;
  const queued = queuedRoundRefusal(key, entry);
  if (queued !== null) return queued;
  if (entry.phase !== "finished") return `${key} is still running: Respond answers a run that has finished`;
  return finishedRunRefusal(key, entry, found);
}

/**
 * Why a queued run's Respond cannot act on it: a talk session is already queued and a round would share its session, or a round is already queued, or the run
 * has not run yet and so names no pull request to answer. Null when the run is not queued, which is not a refusal here.
 * @param key the run's key
 * @param entry the run's board entry, when it is on the board
 * @returns the refusal, or `null`
 */
function queuedRoundRefusal(key: string, entry: ViewEntry): string | null {
  if (entry.phase === "queued" && entry.talk === true) return `a talk session is already queued for ${key}: a round would share its session`;
  if (entry.phase === "queued") return entry.review === undefined ? `${key} has not run yet, so there is no pull request to answer` : `a round is already queued for ${key}`;
  return null;
}

/**
 * Why a finished run's Respond cannot act on it: the tracker has completed or canceled the ticket (but see {@link isCompletedWithPartialOpen}), no pull request is open on the board's record or on `found`,
 * or the outcome concluded or was stopped. When a continuation can be queued, the first two refusals say so instead. Null when it can act.
 * @param key the run's key
 * @param entry the run's board entry, finished
 * @param found the pull requests found alongside the board's record
 * @returns the refusal, or `null`
 */
function finishedRunRefusal(key: string, entry: ViewEntry, found: readonly PullRequest[]): string | null {
  const queued = queueToContinue(entry);
  if (SETTLED.has(entry.trackerState ?? "") && !isCompletedWithPartialOpen(entry)) return queued ?? `${key}'s ticket is ${entry.trackerState === "completed" ? "completed" : "closed"} in the tracker, so there is nothing to respond to`;
  if (openPulls(entry).length === 0 && found.length === 0) return queued ?? `${key} has no pull request open, so there is no feedback to answer`;
  const kind = entry.outcome?.kind ?? "";
  if (kind === "stopped" || CONCLUDED.has(kind)) return `${key} ${kind === "stopped" ? "was stopped" : `concluded (${kind})`}: there is nothing for a worker to answer`;
  return null;
}
