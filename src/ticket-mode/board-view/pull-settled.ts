// @ts-check
/** Split from `pull-status-and-notes.ts`, whose public API is at the 50 members a module may export. The page loads this folder as one script, so a name is exported once, here. */
import { canonicalPull } from "./pull-url.ts";
import { openPulls, pullsOf, type ViewEntry } from "./view-types-and-filters.ts";
import type { RunStatus } from "./view-types-and-filters.types.ts";

/**
 * Whether the tracker finished a ticket whose work is not finished (A11-178): the run is finished, the tracker reads Completed, and no person is known to have completed it, while the run's last merged
 * pull requests declared themselves partial (their bodies read, A11-181), or the run is a later plan step (`steps` is not empty) with pull requests of its own that have not all merged. The tracker's own integration does this on a merge
 * whose body carries a closing word beside the ticket's key, whatever else the body says; the board puts such a ticket back, and flags the run where it could not. A `Closes` merge, a run that never
 * declared `partial`, a run with no pull request of its own and a ticket a person completed are none of these. A `partial` counts only once the merged pull requests' bodies have been read, since the outcome's words alone would reopen a ticket a `Closes` merge finished. PURE.
 *
 * @param entry the run, with its outcome, its pull requests and the tracker's state of its ticket
 */
export function isCompletedEarly(entry: ViewEntry): boolean {
  if (entry.phase !== "finished" || entry.trackerState !== "completed" || entry.completedBy === "person") return false;
  const settled = settledByPulls(entry);
  const isPartialMerged = entry.partial !== undefined && entry.declared !== undefined && settled === "completed";
  const isLaterStepOpen = ((entry.steps ?? []).length > 0 || entry.continues !== undefined) && pullsOf(entry).length > 0 && settled === null;
  return isPartialMerged || isLaterStepOpen;
}

/**
 * Whether a finished partial run still has a pull request open although the tracker reads its ticket Completed (HEY-206): the pull request's feedback still needs an answer, whoever completed the ticket, so a
 * person's Respond acts on it. Not for drafts, whose Respond is the approval a Completed ticket refuses. PURE.
 *
 * @param entry the run, with its outcome, its pull requests and the tracker's state of its ticket
 */
export const isCompletedWithPartialOpen = (entry: ViewEntry): boolean =>
  entry.phase === "finished" && entry.partial !== undefined && entry.trackerState === "completed" && entry.outcome?.kind !== "draft-pr" && openPulls(entry).length > 0;

/**
 * A finished run's status from its pull requests alone, once each has merged or closed: completed when any merged, cancelled when every one
 * closed unmerged. `null` while one is still open, and for a run with none. The pull requests are the run's own ({@link pullsOf}), whatever its outcome
 * was: its result's, or the round's it answered. Never every pull request the ticket links, since an earlier run's merged one is not this run's work (A11-153).
 *
 * @param entry the run, whose own pull requests are read
 */
export function settledByPulls(entry: ViewEntry): RunStatus | null {
  const states = pullsOf(entry).map(({ url }) => stateOf(entry, url));
  if (states.length === 0 || states.some((state) => !(state === "merged" || state === "closed"))) return null;
  return states.includes("merged") ? "completed" : "cancelled";
}

/** The state `entry` recorded for the pull request at `url`: by its address as recorded, else by its canonical one, so a record made under another spelling of the address still reads. PURE. */
function stateOf(entry: ViewEntry, url: string): string | undefined {
  const exact = entry.pullStates?.[url];
  if (exact !== undefined || entry.pullStates === undefined) return exact;
  const canonical = canonicalPull(url);
  return Object.entries(entry.pullStates).find(([recorded]) => canonicalPull(recorded) === canonical)?.[1];
}
