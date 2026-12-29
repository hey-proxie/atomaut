/**
 * The four conflict-metric figures over a window of pull requests: counts, lifetimes, reconciliations and hotspot files.
 */

import { gh } from "../checkout-commands.ts";
import type { GhRun } from "../checkout-commands.types.ts";
import type { DatedPull, TouchingPull } from "./conflict-metrics.types.ts";
import { mergedPRNeededReconciliation } from "./merge-reconciliation.ts";
import { prsClosedUnmerged, prsMerged, prsOpened } from "./pull-windows.ts";
import type { ListingDependencies } from "./pull-windows.types.ts";

export const MINUTE_MS = 60_000;

export const MEDIAN = 0.5;

export const P90 = 0.9;

/** The live entry board-report calls for each edition. It reads GitHub through gh, so no test may call it.
 *
 * @param since the window's start, as an ISO date/time
 */
export function conflictMetrics(since: string) {
  return composeConflictMetrics(since, { run: gh });
}

/**
 * The four conflict-metric figures in one call, with the listings handed in as `run`. A test hands in recorded
 * listings, so the whole composition runs without reaching GitHub.
 *
 * Every figure states the window it was read over, since two correct counts over different windows read as a
 * disagreement. The conflict count keeps "could not tell" apart from "did not need to reconcile", so an
 * uninspectable PR is never folded into a clean zero. The method field states the reads and git commands used,
 * because a count nobody can recompute is an opinion.
 *
 * @param since the window's start, as an ISO date/time
 * @param deps the listing reader
 * @param deps.run the gh listing, required: a defaulted one would be a live gh call from a test suite
 */
export function composeConflictMetrics(since: string, { run }: ListingDependencies = {}) {
  return {
    since,
    method: CONFLICT_METRIC_METHOD,
    ...figuresOf(readPullsOf(since, run)),
  };
}

const CONFLICT_METRIC_METHOD = "opened/merged/closed via the `pullRequests` connection read newest-first by createdAt (opened) or updatedAt (merged, "
  + "closed) back to <since>, each kept by its own createdAt/mergedAt/closedAt >= <since>, deduped by PR number for the hotspot table; lifetime is mergedAt-createdAt in "
  + "minutes over PRs merged in the window; the conflict signal walks each merged PR's own merge "
  + "commit (`git show --format=%P`, `git merge-base`, `git log --merges base..branchTip`) for a merge "
  + "commit inside its own branch history -- a proxy for 'needed to reconcile with a diverged main', "
  + "never a textual-conflict proof, since GitHub's mergeable/mergeStateStatus is a live snapshot and "
  + "reports UNKNOWN for anything already merged or closed.";

function readPullsOf(since: string, run: GhRun | undefined) {
  return { opened: prsOpened(since, { run }), merged: prsMerged(since, { run }), closedUnmerged: prsClosedUnmerged(since, { run }) };
}

function figuresOf(pulls: ReturnType<typeof readPullsOf>) {
  const { opened, merged, closedUnmerged } = pulls;
  return {
    opened: opened.length,
    merged: merged.length,
    closedUnmerged: closedUnmerged.length,
    lifetimeMinutes: lifetimeFiguresOf(merged),
    reconciliation: reconciliationFiguresOf(merged),
    hotspotFiles: hotspotFiles(distinctPullsOf(opened, merged, closedUnmerged)),
  };
}

function lifetimeFiguresOf(merged: ReturnType<typeof prsMerged>) {
  const lifetimeMinutes = mergeLifetimeMinutes(merged);
  return { count: lifetimeMinutes.length, medianMinutes: percentile(lifetimeMinutes, MEDIAN), p90Minutes: percentile(lifetimeMinutes, P90) };
}

function reconciliationFiguresOf(merged: ReturnType<typeof prsMerged>) {
  const reconciliation = merged.map((pr) => mergedPRNeededReconciliation(pr));
  return { neededReconciliation: reconciliation.filter((r) => r === true).length, of: merged.length, unresolvable: reconciliation.filter((r) => r === null).length };
}

function distinctPullsOf(...lists: ReturnType<typeof prsMerged>[]) {
  return new Map(lists.flat().map((pr) => [pr.number, pr])).values().toArray();
}

/**
 * @param sortedAscending the values, smallest first
 * @param fraction the share from 0 to 1, for example 0.9 for the 90th percentile
 */
function percentile(sortedAscending: number[], fraction: number): number | null {
  if (sortedAscending.length === 0) return null;
  const index = Math.min(sortedAscending.length - 1, Math.max(0, Math.ceil(fraction * sortedAscending.length) - 1));
  return sortedAscending[index];
}

/** Minutes from open to merge, one per PR that carries both timestamps, ascending.
 *
 * @param mergedPRs the merged pull requests
 */
export function mergeLifetimeMinutes(mergedPRs: DatedPull[]) {
  return mergedPRs
    .filter((pr) => pr.createdAt && pr.mergedAt)
    .map((pr) => (Date.parse(pr.mergedAt ?? "") - Date.parse(pr.createdAt ?? "")) / MINUTE_MS)
    .toSorted((a, b) => a - b);
}

/** The five (or `limit`) files touched by the most distinct PRs. A PR touching a file five times still counts
 * once, because the hazard measured is how many authors converged on a file, not how much it changed.
 *
 * @param prs the pull requests, each with its changed files
 * @param limit how many files to return, five by default
 */
export function hotspotFiles(prs: TouchingPull[], limit: number = 5) {
  const touchedBy: Map<string, Set<number>> = new Map();
  for (const pr of prs) {
    const files = pr.files ?? [];
    for (const file of files) recordTouch(touchedBy, file.path, pr.number);
  }
  return [...touchedBy]
    .map(([path, prNumbers]) => ({ path, prCount: prNumbers.size }))
    .toSorted((a, b) => b.prCount - a.prCount || a.path.localeCompare(b.path))
    .slice(0, limit);
}

function recordTouch(touchedBy: Map<string, Set<number>>, filePath: string, prNumber: number): void {
  const set = touchedBy.get(filePath) ?? new Set();
  set.add(prNumber);
  touchedBy.set(filePath, set);
}
