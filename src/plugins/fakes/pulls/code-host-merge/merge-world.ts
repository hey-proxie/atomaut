/** What the merge operations read of the world a test seeds: a pull request, its state, its queue entry and the node the armed rule reads. */

import type { QueueEntry, QueuePull } from "../../../contracts/code-host-rows/record-shapes.types.ts";
import type { FakeRowPull, FakeRowsWorld } from "../../code-host-rows-world/index.types.ts";
import type { ArmedPullNode } from "../code-host-merge.types.ts";
import { isClosedUnmerged } from "../pull-closed.ts";

export const stateOf = (pull: FakeRowPull): "OPEN" | "MERGED" | "CLOSED" => (pull.merged ? "MERGED" : (isClosedUnmerged(pull) ? "CLOSED" : "OPEN"));

export const pullOf = (world: FakeRowsWorld, number: number | string): FakeRowPull => {
  const pull = world.pulls.get(Number(number));
  if (pull === undefined) throw new Error(`the fake holds no pull request #${number}`);
  return pull;
};

export const pullByHead = (world: FakeRowsWorld, head: string): FakeRowPull | undefined => world.pulls.values().find((pull) => pull.headRefOid === head);

export const entryOf = (world: FakeRowsWorld, number: number): QueueEntry | undefined => (Error.isError(world.queue.entries) ? undefined : world.queue.entries.find((entry) => entry.pull === number));

export const queuePullOf = (pull: FakeRowPull): QueuePull => ({ number: pull.number, title: pull.title ?? `Pull ${pull.number}`, headRefName: pull.headRefName, mergeable: pull.mergeable ?? "MERGEABLE",
  mergeStateStatus: pull.mergeStateStatus ?? "CLEAN", isDraft: pull.isDraft, statusCheckRollup: pull.rollup ?? [] });

export const openPulls = (world: FakeRowsWorld): FakeRowPull[] => world.pulls.values().filter((pull) => stateOf(pull) === "OPEN").toArray();

export const callOf = (world: FakeRowsWorld) => (line: string): void => { world.calls.push(line); };

/**
 * The armed rule's node for a pull request: merged, auto-merge requested, or sitting in the queue.
 * @param world the seeded world, which holds the pull requests and the queue
 * @param number the pull request's number
 */
export function armedNodeOf(world: FakeRowsWorld, number: number | string): ArmedPullNode {
  const pull = pullOf(world, number);
  const entry = entryOf(world, pull.number);
  return { number: pull.number, isDraft: pull.isDraft, merged: pull.merged, autoMergeRequest: pull.armed ? { enabledAt: "2026-01-01T00:00:00Z" } : null, mergeQueueEntry: entry === undefined ? null : { state: entry.state } };
}
