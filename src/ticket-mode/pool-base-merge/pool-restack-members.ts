// @ts-check
/** What of a finished run's stacks the sweep looks at (A11-248): the branches a pull request may be stacked on, and the open pull requests the restack takes, of the stack the run records and of one found with no record (HEY-44). */
import { doesMergeBase } from "../board-view/pull-status-and-notes/pull-watch.ts";
import { openPulls } from "../board-view/view-types-and-filters.ts";
import { stackBlockersOf } from "../board-view/waits-on.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { log } from "../pool/pool-state.ts";
import type { Entry } from "../queue/queue-entries-and-outcomes.ts";
import type { FoundMember, StackMember } from "./pool-found-stack.types.ts";
import type { NothingBelowInput, RecordedMembersInput, RestackMembersInput } from "./pool-restack-members.types.ts";
import { basePullsOf } from "./pool-stack-base.ts";

/**
 * The open pull requests of the stacks of the run `entry` that have no note in `bases`, each with the member below it: those of the stack the run records, read from the queue of `context`, and those the sweep `found` with no record. None for a run the base merge
 * leaves alone ({@link mergesBase}): the restack pushes the default branch into a pull request too.
 */
export function restackMembers(context: PoolContext, entry: Entry, { bases, found }: RestackMembersInput): readonly StackMember[] {
  if (!doesMergeBase(entry)) return [];
  const unrecorded = found.filter(({ url }) => bases[url] === undefined);
  return entry.stackBase === undefined ? unrecorded : [...recordedMembers(context, entry, { stack: entry.stackBase, bases }), ...unrecorded];
}

/** The branches a pull request of `entry` may be stacked on, so its base is one the board moves: a blocker's, the step's before it, the recorded stack's and those the sweep `found`. PURE. */
export function stackedBranchesOf(entry: Entry, found: readonly FoundMember[]): ReadonlySet<string> {
  const blockers = stackBlockersOf(entry).flatMap(({ branch }) => (branch ? [branch] : []));
  const recorded = [entry.stepBase, entry.stackBase].flatMap((stack) => (stack === undefined ? [] : [stack.branch]));
  return new Set([...blockers, ...recorded, ...found.map(({ branch }) => branch)]);
}

/** {@link restackMembers} of `entry` for the recorded `stack`, those with a note in `bases` aside. One with no blocker pull request in the queue of `context` to look at is said once in the log. */
function recordedMembers(context: PoolContext, entry: Entry, { stack, bases }: RecordedMembersInput): readonly StackMember[] {
  const members = openPulls(entry).filter((pr) => pr.repo === stack.repo && bases[pr.url] === undefined);
  if (members.length === 0) return [];
  const blocker = context.store.get().entries.find((candidate) => candidate.ticket.key === stack.key);
  const candidates = basePullsOf(entry, stack, blocker);
  if (candidates.length > 0) return members.map(({ url }) => ({ url, key: stack.key, candidates }));
  sayNothingBelow(context, entry, { stack, blockerListed: blocker !== undefined });
  return [];
}

/** Says once for `context` why the pull request of `entry`, stacked as `stack` records, is left as it is: the blocker is not on the queue (`blockerListed` false), or has no pull request in the stack's repository. */
function sayNothingBelow(context: PoolContext, entry: Entry, { stack, blockerListed }: NothingBelowInput): void {
  const said = `${entry.ticket.key}:${stack.key}`;
  if (context.restackSaid.has(said)) return;
  const why = blockerListed ? `its blocker ${stack.key} has no pull request in ${stack.repo}` : `its blocker ${stack.key} is not on the queue`;
  log(`${entry.ticket.key}: ${why}, so its pull request is left as it is when the member below merges`);
  context.restackSaid.add(said);
}
