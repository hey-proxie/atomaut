/** What a blocker of a run says of its own state: the planner's break of a wait cycle, its merged pull requests, and what their declarations say still remains of its ticket. */
import { settledByPulls } from "../pull-requests/pull-settled.ts";
import { stepNamed } from "../steps/plan-steps/declaration.ts";
import type { ViewBlocker, ViewEntry } from "../view-types-and-filters.ts";
import type { BrokenBlock } from "./blocker-facts.types.ts";

/**
 * The planner's break of a wait cycle at this blocker of the run, or undefined when it broke none here. PURE.
 * @param entry the run
 * @param blocker the blocker to look up
 */
export const brokenAt = (entry: ViewEntry, blocker: Pick<ViewBlocker, "key">): BrokenBlock | undefined => (entry.brokenBlockers ?? []).find(({ key }) => key.toUpperCase() === blocker.key.toUpperCase());

/**
 * Whether the planner broke a wait cycle at this blocker of the run: it holds nothing, though the tracker still lists it, unless the run's own worker later waited on that ticket again ({@link isStoppedFor}). PURE.
 * @param entry the run
 * @param blocker the ticket the run waits on or stacks on
 */
export const isBroken = (entry: ViewEntry, blocker: Pick<ViewBlocker, "key">): boolean => brokenAt(entry, blocker) !== undefined;

/**
 * Whether the planner said the run waits for this blocker to merge, rather than stacking on it: its key is in the run's `waitMerged`.
 * @param entry the run
 * @param blocker the ticket the run waits on or stacks on
 */
export const isWaitingToMerge = (entry: ViewEntry, blocker: ViewBlocker): boolean => (entry.waitMerged ?? []).includes(blocker.key);

/**
 * The merged pull requests of a blocker. PURE.
 * @param blocker the ticket the run waits on or stacks on
 */
const mergedPullsOf = (blocker: ViewBlocker): string[] => Object.entries(blocker.pulls ?? {}).filter(([, state]) => state === "merged").map(([url]) => url);

/**
 * What a finished run's worker declared remains of its ticket, once its pull requests have merged (the run then reads Needs you, or the board queues the next step in its place), or null. PURE.
 * @param run the finished run
 */
const mergedPartialOf = (run: ViewEntry): string | null => (run.phase === "finished" && settledByPulls(run) === "completed" ? (run.partial ?? null) : null);

/**
 * Whether a merged pull request of a blocker has not been read for this run yet: what it declared is not known, or, for a work run, what it found could not be learned (HEY-409). A review round and a talk session learn nothing, so a mark
 * left on one holds nothing.
 * @param entry the run
 * @param blocker the ticket the run waits on or stacks on
 */
export const hasUnread = (entry: ViewEntry, blocker: ViewBlocker): boolean => mergedPullsOf(blocker).some((url) => entry.blockersDeclared?.[url] === undefined || (isLearningFindings(entry) && entry.findingsUnread?.includes(url) === true));

/** Whether the sweep learns its blockers' findings for `entry`: a work run, and no review round or talk session. PURE. */
const isLearningFindings = (entry: ViewEntry): boolean => entry.review === undefined && entry.talk !== true;

/**
 * Whether a blocker's pull requests have merged: at least one has, and none is still open. Linear completes a ticket on a merge only where its
 * team's workflow says so, and not at all for a pull request that says `Refs`, so a run must not wait on the tracker's word alone. A canceled or
 * duplicate blocker is not read by its pull requests: its state alone lets it go ({@link isDoneFor}), and a run is never stacked on it ({@link stackBaseOf}).
 * @param blocker the ticket the run waits on or stacks on
 */
export function arePullsMerged(blocker: ViewBlocker): boolean {
  if (blocker.state === "canceled" || blocker.state === "duplicate") return false;
  const states = Object.values(blocker.pulls ?? {});
  return states.includes("merged") && !states.includes("open");
}

/**
 * Why a merged blocker holds for a partial merge, as a card says it: the plan step the `Partial:` words name, else that its last merged pull request is partial. PURE.
 * @param remains the text of what remains of the ticket
 */
export function partialWord(remains: string): string {
  const step = stepNamed(remains);
  return step === null ? "its last merged pull request is partial" : `step ${step.step} of ${step.of} merged`;
}

/**
 * What a blocker's merged pull requests say remains of its ticket, or null when they leave nothing. The bodies the run recorded (`blockersDeclared`) say it: some merged pull request declared `Partial:`
 * and none closed the ticket. Neither the blocker's pull requests nor their declarations carry a merge time, so "the last one declared partial" is read as that; in the sequence the brief gives (partial steps, then the
 * one that closes) the two agree. The blocker's own finished run on the board says it too, when its worker declared the pull requests partial and they merged, which needs no body read.
 * @param entry the run
 * @param blocker the ticket the run waits on or stacks on
 * @param entries the board's runs
 */
export function partialMergeOf(entry: ViewEntry, blocker: ViewBlocker, entries: readonly ViewEntry[]): string | null {
  const declared = mergedPullsOf(blocker).flatMap((url) => entry.blockersDeclared?.[url] ?? []);
  if (declared.some(({ kind }) => kind === "closes")) return null;
  for (const one of declared) if (one.kind === "partial") return one.remains;
  const run = entries.find((entry) => entry.ticket.key === blocker.key);
  return run === undefined ? null : mergedPartialOf(run);
}

/**
 * The words a blocker's live run is described by on a card: where it is, as {@link runStatus} reads its phase and fields.
 * @param run the blocker's live run
 */
export function liveWord(run: Omit<ViewEntry, "talkFrom">): string {
  if (run.phase === "finished" || run.waiting) return "waiting on a question";
  if (run.plan) return "planning";
  if (run.review) return "in a review round";
  return run.phase === "queued" ? "queued" : "running";
}
