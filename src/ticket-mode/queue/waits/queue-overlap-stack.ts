// @ts-check
/**
 * Overlap means stack, not wait: `nextStarts` decides which run a queued run is stacked on from what the queue holds alone, so these transitions must keep the paths, pushed heads and stack that decision reads.
 */

import { withoutKeys } from "../../../lib/values/without-keys.ts";
import { ENDED_TICKETS } from "../../board-view/file-holds/overlap-hold/holding-runs.ts";
import type { OverlapStackRecord } from "../../board-view/file-holds/overlap-stack.types.ts";
import { pullsOf } from "../../board-view/view-types-and-filters.ts";
import { type Entry, type Queue, replace } from "../queue-entries-and-outcomes.ts";
import type { PushedHead } from "./queue-overlap-stack.types.ts";

/**
 * The same lists, by their words: a list is no change when it names the same paths in the same order.
 * @param a the list recorded so far, or undefined when none is
 * @param b the list just read
 */
export const isSameList = (a: readonly string[] | undefined, b: readonly string[]): boolean => a !== undefined && a.length === b.length && a.every((path, at) => path === b[at]);

/**
 * Record the paths ticket `key`'s Region names (`regionClaimsOf`). Nothing is written when the run holds them already. PURE.
 * A queued run with no plan and no pull request claims these paths.
 * @param queue the queue to record in
 * @param key the ticket key of the run
 * @param paths the paths the ticket's Region names
 */
export function recordRegionPaths(queue: Queue, key: string, paths: readonly string[]): Queue {
  return replace(queue, key, (entry) => (isSameList(entry.regionPaths, paths) ? entry : { ...entry, regionPaths: paths }));
}

/**
 * Record the commit each live run's own branch is at on the remote of its repository, by ticket key, for the runs given. A run that is no longer live keeps what it has. PURE.
 * A queued run builds on this branch while that run has no pull request.
 * @param queue the queue to record in
 * @param pushed the pushed repository and head of each run, by ticket key
 */
export function recordPushedHeads(queue: Queue, pushed: ReadonlyMap<string, PushedHead>): Queue {
  return { ...queue, entries: queue.entries.map((entry) => {
    const found = pushed.get(entry.ticket.key);
    return found === undefined || isSamePush(entry.pushed, found) ? entry : { ...entry, pushed: found };
  }) };
}

/**
 * Whether the entry already records this push: the pushed repository and head it holds are the ones herdr
 * recorded. PURE.
 * @param pushed the pushed head the entry records, when it records one
 * @param found the push herdr recorded for the run
 * @returns whether the entry already records the push
 */
function isSamePush(pushed: PushedHead | undefined, found: PushedHead): boolean {
  return pushed?.repo === found.repo && pushed.head === found.head;
}

/**
 * Record in `queue` the files the worktree of each run in `read` has committed beyond the default branch, by ticket key. An empty list is a worktree read that holds no commit, and is kept as one: a run waiting on a person gives up
 * its repository's hold only on such a read. Null is a worktree that could not be read, which keeps no list, so the run holds its repository. PURE.
 * @param queue the queue to record in
 * @param read the committed files of each run's worktree by ticket key, or null when the worktree could not be read
 */
export function recordCommittedFiles(queue: Queue, read: ReadonlyMap<string, readonly string[] | null>): Queue {
  return { ...queue, entries: queue.entries.map((entry) => {
    const found = read.get(entry.ticket.key);
    if (found === undefined || isRecorded(entry.committedFiles, found)) return entry;
    const rest = withoutKeys(entry, "committedFiles");
    return found === null ? rest : { ...rest, committedFiles: found };
  }) };
}

/**
 * Whether `found`, a read of a worktree's committed files (null: unread), is what `recorded` already says. PURE.
 * @param recorded the committed files the entry records, or undefined for none
 * @param found the read of the worktree's committed files, or null when it was unread
 */
const isRecorded = (recorded: readonly string[] | undefined, found: readonly string[] | null): boolean =>
  (found === null ? recorded === undefined : isSameList(recorded, found));

/**
 * Record the run `key` is stacked on because their files overlap, before its worker is prepared: its brief reads it (`stackedOn`). PURE.
 * @param queue the queue to record in
 * @param key the ticket key of the stacked run
 * @param stack the run it is stacked on
 */
export function recordOverlapStack(queue: Queue, key: string, stack: OverlapStackRecord): Queue {
  return replace(queue, key, (entry) => ({ ...entry, overlapStack: stack }));
}

/**
 * The queue with the overlap stacks cleared of the queued runs whose base's work is over ({@link isSettled}): such a run is decided again from what it overlaps now. A run that has started keeps its stack, as it keeps its listed blockers, since the restack
 * finds the branch it was stacked on by it, and reads the base's pull requests for whether they have merged (`stackBlockersOf`). The queue itself when none is cleared. PURE.
 * @param queue the queue whose stacks are settled
 */
export function dropSettledOverlapStacks(queue: Queue): Queue {
  const settled = queue.entries.filter((entry) => entry.phase === "queued" && entry.overlapStack !== undefined && isSettled(entry.overlapStack, queue.entries.find((each) => each.ticket.key === entry.overlapStack?.key)));
  if (settled.length === 0) return queue;
  return { ...queue, entries: queue.entries.map((entry) => (settled.includes(entry) ? withoutStack(entry) : entry)) };
}

/**
 * Whether the work the run below is stacked on is over: its ticket has ended, every pull request it has is merged or closed (and it has one), or its run is gone from the queue. PURE.
 * @param stack the overlap stack of the queued run
 * @param below the run it is stacked on, or undefined when that run is gone from the queue
 */
function isSettled(stack: OverlapStackRecord, below: Entry | undefined): boolean {
  if (below === undefined || ENDED_TICKETS.has(below.trackerState ?? "")) return true;
  const pulls = pullsOf(below);
  return pulls.length > 0 && pulls.every(({ url }) => below.pullStates?.[url] === "merged" || below.pullStates?.[url] === "closed");
}

/**
 * The run without its overlap stack.
 * @param given the run, with the overlap stack it drops
 * @param given.overlapStack the stack to drop, left out of the result
 */
const withoutStack = ({ overlapStack: _settled, ...entry }: Entry): Entry => entry;
