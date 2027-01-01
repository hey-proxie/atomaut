import type { BranchCiRun } from "../plugins/contracts/code-host.ts";

/** One merge group's branch, with every run on it, or null when they could not be read. */
export type QueueGroup = Readonly<{ branch: string; runs: readonly BranchCiRun[] | null }>;

/** The merge groups read of each repository, by `owner/name`; null for a repository whose list of `merge_group` runs was not read. */
export type QueueGroups = Readonly<Record<string, readonly QueueGroup[] | null>>;

/** How a set of figures spreads, over `samples` of them: the median and the 90th percentile, each null with no sample. */
export type Spread = Readonly<{ samples: number; median: number | null; p90: number | null }>;

/** What one repository's pull requests waited, in milliseconds. */
export type QueueDelay = Readonly<{
  days: number; firstDay: string; lastDay: string; merged: number; unapproved: number;
  removals: Readonly<Record<string, number>>; toFirstLeaving: Spread; toMerged: Spread;
}>;

/** What one repository's merge groups cost. A group not read, or still running, is counted and is in no figure. */
export type QueueCost = Readonly<{ sampled: number; unread: number; unfinished: number; since: string | null; runnerMinutes: Spread; totalMinutes: number; weightedMinutes: number }>;

/** The baseline of one repository; `cost` is null when its queue runs were not read. */
export type Baseline = Readonly<{ repository: string; delay: QueueDelay; cost: QueueCost | null }>;
