/** The status a run shows on the board, the count of runs per status, and the runs a status filter lists. */
import { RUN_STATUSES, type ViewEntry } from "../view-types-and-filters.ts";
import type { RunStatus } from "../view-types-and-filters.types.ts";
import { isAwaitingReviewOutOfDraft, isBeingPublished } from "./publish-state.ts";
import type { ViewPublish } from "./publish-state.types.ts";
import { runStatus } from "./status-and-holds.ts";

/**
 * How many runs have each status, as the board shows them.
 * @param entries the board's runs
 * @param publish the board's publish run, when one is posting
 */
export function statusCounts(entries: readonly ViewEntry[], publish?: ViewPublish): Map<RunStatus, number> {
  const counts = new Map<RunStatus, number>(RUN_STATUSES.map(({ status }) => [status, 0]));
  for (const entry of entries) {
    const status = shownStatus(entry, publish, entries);
    counts.set(status, (counts.get(status) ?? 0) + 1);
  }
  return counts;
}

/**
 * The status the board shows for a run: its {@link runStatus}, except that a run Ready to merge, or Awaiting review out of draft (which a machine that publishes before review posts), is Publishing while the board's `publish` run is
 * posting it. The pool, and what a run offers or is watched for, go by `workStatus`, which still calls that run what it was.
 * @param entry the run
 * @param publish the board's publish run, when one is posting
 * @param entries the board's runs
 */
export function shownStatus(entry: ViewEntry, publish: ViewPublish | undefined, entries: readonly ViewEntry[] = []): RunStatus {
  const status = runStatus(entry, entries);
  const publishing = (status === "ready-to-merge" || isAwaitingReviewOutOfDraft(entry, status)) && isBeingPublished(entry, publish);
  return publishing ? "publishing" : status;
}

/**
 * The runs a filter shows (every run for `null`), the most recently active first, as GitHub lists its runs.
 * @param entries the board's runs
 * @param filter the status to show, or null for every run
 * @param publish the board's publish run, when one is posting
 */
export function runsShown<T extends ViewEntry>(entries: readonly T[], filter: RunStatus | null, publish?: ViewPublish): T[] {
  const latest = (entry: ViewEntry) => entry.finishedAt ?? entry.startedAt ?? entry.queuedAt ?? 0;
  return entries.filter((entry) => filter === null || shownStatus(entry, publish, entries) === filter).toSorted((a, b) => latest(b) - latest(a));
}
