// @ts-check
/**
 * What a run's card says of an update of atomaut.
 */
import { clockOf, shortVersion, versionLine } from "../run-view/update-banner.ts";
import type { UpdateView } from "../run-view/update-banner.types.ts";
import type { ViewEntry } from "../view-types-and-filters.ts";

/**
 * Whether a run that holds its copy of atomaut (it is live, or a parked workspace is open) was started on a version that is not the instance's. PURE.
 * @param entry the run's card entry
 * @param instanceVersion the version the instance runs on, or null
 */
const isOffInstanceVersion = (entry: ViewEntry, instanceVersion: string | null): boolean => {
  const isHoldsVersion = entry.phase === "starting" || entry.phase === "running" || entry.workspace !== undefined;
  return isHoldsVersion && instanceVersion !== null && entry.toolVersion !== instanceVersion;
};

/**
 * What a run's card says of the update, one line each, in order. While a breaking update drains, a live run says it is "finishing before the update" and a queued one "waits for the update".
 * A run the board stopped for an update says when, and which release it resumes on, until its round starts. A live or parked run whose version is not the instance's says which it is on. A run on
 * the instance's version, and every run while no update drains, say nothing. PURE.
 * @param entry the run's card entry
 * @param view the update the board is draining, when there is one
 */
export function updateLines(entry: ViewEntry, view: UpdateView | undefined): string[] {
  if (view === undefined) return [];
  const lines: string[] = [];
  const stopped = entry.stoppedForUpdate;
  if (stopped !== undefined && entry.phase === "queued") lines.push(`stopped for the update at ${clockOf(stopped.at)} and re-queued; resumes on ${shortVersion(stopped.target)}`);
  else if (view.note !== null) {
    if (entry.phase === "starting" || entry.phase === "running") lines.push("finishing before the update");
    else if (entry.phase === "queued") lines.push("waits for the update");
  }
  if (isOffInstanceVersion(entry, view.instanceVersion) && entry.toolVersion !== undefined && view.instanceVersion !== null) lines.push(versionLine(entry.toolVersion, view.instanceVersion));
  return lines;
}
