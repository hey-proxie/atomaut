/** Whether a run starts on top of a blocker, and on which branch and pull request, under the depth a stack may have. */
import { blockerStepOf, isStackFullAt, openPullIn } from "../steps/chained-step.ts";
import type { ViewBlocker, ViewEntry } from "../view-types-and-filters.ts";
import { doesNeverFinish, repositoryOf } from "../waits-on.ts";
import { arePullsMerged, isWaitingToMerge } from "./blocker-facts.ts";
import type { StackBase } from "./blocker-stacking.types.ts";


/**
 * What a run stacks on for `blocker`, or null when it waits for it. A blocker is stackable in the run's repository when its branch is pushed there (`head`) or
 * it has an open pull request there, since a pull request is not needed for a branch to be built on. It is not when the planner said to wait for it to merge
 * (`waitMerged`), when the run neither lists it as a blocker nor is stacked on it already, when it is canceled or a duplicate (it holds nothing, and its branch is not built on: the run starts on the default branch), when its pull requests have all merged (its work is on the default branch), or when no
 * repository is planned or defaulted for the run. A blocker BETWEEN PLAN STEPS (A11-557, `chained-step.ts`) has merged pull requests for its earlier steps, which do not let it go: its current step's branch is stacked on. Given `entries`, the board's runs,
 * a blocker that is itself stacked on an unmerged pull request is not stacked on either, since a stack is at most two deep. PURE.
 * @param entry the run
 * @param blocker the blocker it would stack on
 * @param entries the board's runs
 */
export function stackBaseOf(entry: ViewEntry, blocker: ViewBlocker, entries: readonly ViewEntry[] = []): StackBase | null {
  if (!isStackedOn(entry, blocker) && !isListed(entry, blocker)) return null;
  return isTooDeepFor(entry, blocker, entries) ? null : buildableBase(entry, blocker, entries);
}

/** Whether the run `entry` is already stacked on `blocker`, by its recorded base or by the run it overlaps: it keeps that stack until it drains, whatever else it waits on. PURE. */
export const isStackedOn = (entry: ViewEntry, blocker: ViewBlocker): boolean => entry.stackBase?.key === blocker.key || entry.overlapStack?.key === blocker.key;

/** Whether the run `entry` lists `blocker` as one of its blockers: a run that only shares files with it does not (HEY-184). PURE. */
const isListed = (entry: ViewEntry, blocker: ViewBlocker): boolean => (entry.blockers ?? []).some(({ key }) => key === blocker.key);

/** Whether a stack on `blocker` would be three deep for the run `entry`, over the runs `entries` (A11-557): the blocker is stacked on an unmerged pull request, and the run is not stacked on it already (its recorded base, or the run it overlaps), which it keeps. PURE. */
const isTooDeepFor = (entry: ViewEntry, blocker: ViewBlocker, entries: readonly ViewEntry[]): boolean =>
  !isStackedOn(entry, blocker) && isStackFullAt(blocker, entries);

/**
 * Whether a run may not stack on `blocker` at all: the blocker is waited on until its branch merges, will never finish, or has merged away.
 * @param entry the run
 * @param blocker the blocker the run would stack on
 * @param entries the runs on the board
 */
const isNotBuildableOn = (entry: ViewEntry, blocker: ViewBlocker, entries: readonly ViewEntry[]): boolean =>
  isWaitingToMerge(entry, blocker) || doesNeverFinish(blocker.state) || isMergedAway(blocker, entries);

/** What {@link stackBaseOf} makes of `blocker` for the run `entry`, over the runs `entries`, before the depth of the stack is judged ({@link isTooDeepFor}), or null when it has no branch to build on there. PURE. */
export function buildableBase(entry: ViewEntry, blocker: ViewBlocker, entries: readonly ViewEntry[]): StackBase | null {
  const repository = repositoryOf(entry);
  if (repository === null || !blocker.branch || isNotBuildableOn(entry, blocker, entries)) return null;
  const url = openPullIn(blocker, repository);
  const head = blocker.head ?? null;
  return url === null && head === null ? null : { key: blocker.key, url, repo: repository, branch: blocker.branch, head };
}

/** Whether the blocker `blocker` is done with its pull requests, over the runs `entries`: they have merged ({@link arePullsMerged}) and its run is not on a later plan step, whose branch is stacked on (A11-557). */
const isMergedAway = (blocker: ViewBlocker, entries: readonly ViewEntry[]): boolean => arePullsMerged(blocker) && blockerStepOf(blocker, entries) === null;
