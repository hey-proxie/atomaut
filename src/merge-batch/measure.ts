/**
 * What the merge queue costs today (HEY-643): how long an approved pull request waits in each repository, from the board's stored days, and the runner minutes of its merge groups. PURE.
 */
import { median } from "../dora/median-of.ts";
import { compareCodeUnits } from "../lib/code-unit-order.ts";
import type { MergedPull } from "../plugins/contracts/code-host-merged-pulls.types.ts";
import { totalsOf } from "../ticket-mode/ci-spend/weigh.ts";
import type { DayCache } from "../ticket-mode/retro-figures/day-cache.types.ts";
import type { Baseline, QueueCost, QueueDelay, QueueGroup, QueueGroups, Spread } from "./measure.types.ts";

const P90 = 0.9;

/** The repositories the stored `days` hold, in order. PURE. */
export const repositoriesOf = (days: DayCache): string[] => [...new Set(Object.values(days).flatMap((byRepository) => Object.keys(byRepository)))].toSorted(compareCodeUnits);

/** The baseline of each repository of `days`, its cost from `groups`. PURE. */
export function baselinesOf(days: DayCache, groups: QueueGroups): Baseline[] {
  return repositoriesOf(days).map((repository) => {
    const own = groups[repository] ?? null;
    return { repository, delay: delayOf(days, repository), cost: own === null ? null : costOf(own) };
  });
}

/** How long the merged pull requests of `repository` waited, over the days of `days` that hold it. PURE. */
function delayOf(days: DayCache, repository: string): QueueDelay {
  const held = Object.keys(days).filter((day) => days[day][repository] !== undefined).toSorted(compareCodeUnits);
  const pulls = held.flatMap((day) => days[day][repository]);
  const approved = pulls.filter(({ approvedAt }) => approvedAt !== null);
  return {
    days: held.length, firstDay: held[0], lastDay: String(held.at(-1)), merged: pulls.length, unapproved: pulls.length - approved.length, removals: removalsOf(pulls),
    toFirstLeaving: spreadOf(approved.map((pull) => firstLeavingOf(pull) - approvedAtOf(pull))),
    toMerged: spreadOf(approved.map((pull) => Date.parse(pull.mergedAt) - approvedAtOf(pull))),
  };
}

/** The spread of `figures`; the 90th percentile is the nearest rank. PURE. */
export function spreadOf(figures: readonly number[]): Spread {
  const sorted = figures.toSorted((one, two) => one - two);
  return { samples: sorted.length, median: median(sorted), p90: sorted[Math.ceil(sorted.length * P90) - 1] ?? null };
}

const approvedAtOf = ({ approvedAt }: MergedPull): number => Date.parse(String(approvedAt));

/** When `pull` first left the queue after its last approval: its first removal since then, or else its merge. A removal before that approval is of an earlier one. PURE. */
function firstLeavingOf(pull: MergedPull): number {
  const since = pull.removals.map(({ at }) => Date.parse(at)).filter((at) => at >= approvedAtOf(pull));
  return Math.min(Date.parse(pull.mergedAt), ...since);
}

/** How often the queue let go of one of `pulls`, by the host's reason. PURE. */
function removalsOf(pulls: readonly MergedPull[]): Record<string, number> {
  const byReason = Map.groupBy(pulls.flatMap(({ removals }) => removals), ({ reason }) => reason);
  return Object.fromEntries(byReason.entries().map(([reason, removals]) => [reason, removals.length]));
}

/** What `groups` cost. PURE. */
function costOf(groups: readonly QueueGroup[]): QueueCost {
  const read = groups.flatMap(({ runs }) => (runs === null ? [] : [runs]));
  const finished = read.filter((runs) => runs.every(({ status }) => status === "completed"));
  const spent = finished.map((runs) => totalsOf(runs));
  const created = finished.flat().map(({ createdAt }) => createdAt).toSorted(compareCodeUnits);
  return {
    sampled: finished.length, unread: groups.length - read.length, unfinished: read.length - finished.length, since: created[0] ?? null,
    runnerMinutes: spreadOf(spent.map(({ minutes }) => minutes)),
    totalMinutes: spent.reduce((sum, { minutes }) => sum + minutes, 0), weightedMinutes: spent.reduce((sum, { weighted }) => sum + weighted, 0),
  };
}
