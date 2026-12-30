/** The operations of the merge queue's dispatcher: the open pull requests, the merge, the comparison with `main` and a branch's deletion. */

import type { CodeHostRows } from "../../../contracts/code-host-rows.types.ts";
import type { FakeRowsWorld } from "../../code-host-rows-world/index.types.ts";
import type { DispatcherOperations } from "../code-host-merge.types.ts";
import { callOf, openPulls, pullOf, queuePullOf } from "./merge-world.ts";

/**
 * What the merge queue's dispatcher asks: the open pull requests, the merge, the comparison with `main` and the deletion of a branch.
 * @param world the seeded world the operations read and write
 */
export function dispatcherOperations(world: FakeRowsWorld): DispatcherOperations {
  return {
    ...mergeQueuedPullOperation(world),
    ...queueBranchOperations(world),
  };
}

function mergeQueuedPullOperation(world: FakeRowsWorld): Pick<CodeHostRows, "mergeQueuedPull"> {
  return {
    mergeQueuedPull: ({ number }) => {
      callOf(world)(`mergeQueuedPull #${number}`);
      const pull = pullOf(world, number);
      pull.merged = true;
      pull.mergedAt = new Date(world.now()).toISOString();
      pull.armed = false;
      return `merged #${number}\n`;
    },
  };
}

function queueBranchOperations(world: FakeRowsWorld): Pick<CodeHostRows, "openPullsForQueue" | "compareWithMain" | "deleteBranchOf"> {
  return {
    openPullsForQueue: () => openPulls(world).map(queuePullOf),
    compareWithMain: ({ branch }) => {
      const answer = world.compare.get(branch) ?? { ahead_by: 0, commits: [] };
      if (Error.isError(answer)) throw answer;
      return answer;
    },
    deleteBranchOf: ({ branch }) => { callOf(world)(`deleteBranchOf ${branch}`); world.deletedBranches.push(branch); },
  };
}
