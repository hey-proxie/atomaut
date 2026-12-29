// @ts-check
/**
 * The fake's operations on the merge queue: its entries, the runs of a merge group and taking a pull request out of it.
 */

import type { CodeHostRows } from "../../contracts/code-host-rows.types.ts";
import type { FakeRowsWorld } from "../code-host-rows-world/index.types.ts";

/**
 * The operations on the merge queue.
 * @param world the world whose merge queue the operations read and write
 */
export function mergeQueueOperations(world: FakeRowsWorld): Pick<CodeHostRows, "queueEntriesOf" | "mergeGroupRunCountOf" | "dequeuePullRequestOf"> {
  return {
    ...queueEntriesOperation(world),
    ...mergeGroupOperation(world),
    ...dequeueOperation(world),
  };
}

function queueEntriesOperation(world: FakeRowsWorld): Pick<CodeHostRows, "queueEntriesOf"> {
  return {
    queueEntriesOf: () => {
      world.calls.push("queueEntriesOf");
      if (Error.isError(world.queue.entries)) throw world.queue.entries;
      return [...world.queue.entries];
    },
  };
}

function mergeGroupOperation(world: FakeRowsWorld): Pick<CodeHostRows, "mergeGroupRunCountOf"> {
  return {
    mergeGroupRunCountOf: ({ sha }) => {
      world.calls.push(`mergeGroupRunCountOf ${sha}`);
      const runs = world.queue.runs.get(sha) ?? 1;
      if (Error.isError(runs)) throw runs;
      return runs;
    },
  };
}

function dequeueOperation(world: FakeRowsWorld): Pick<CodeHostRows, "dequeuePullRequestOf"> {
  return {
    dequeuePullRequestOf: ({ pullId }) => {
      world.calls.push(`dequeuePullRequestOf ${pullId}`);
      world.queue.onDequeue?.();
      world.queue.dequeued.push(pullId);
      if (world.queue.dequeueRefusal !== null) throw new Error(world.queue.dequeueRefusal);
    },
  };
}
