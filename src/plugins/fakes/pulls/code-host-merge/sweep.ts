/** The operations of the sweep: the open pull requests as nodes of the armed rule, a candidate's facts and the outside home's list. */

import type { CodeHostRows } from "../../../contracts/code-host-rows.types.ts";
import type { OpenPullNode } from "../../../contracts/code-host-rows/record-shapes.types.ts";
import type { FakeRowsWorld } from "../../code-host-rows-world/index.types.ts";
import type { SweepOperations } from "../code-host-merge.types.ts";
import { armedFromApi } from "./arming-rules.ts";
import { armedNodeOf, callOf, openPulls, pullOf } from "./merge-world.ts";

/**
 * What the sweep asks: the open pull requests as nodes of the armed rule, the facts of a candidate, whether it merged or is armed, and the outside home's list.
 * @param world the seeded world the reads answer from
 */
export function sweepOperations(world: FakeRowsWorld): SweepOperations {
  return {
    ...sweepReadOperations(world),
    ...sweepFactsOperation(world),
  };
}

function sweepReadOperations(world: FakeRowsWorld): Pick<CodeHostRows, "openPullRequestsQueryArgs" | "readOpenPullNodes" | "isMergedPull" | "isArmedPull" | "isCrossRepositoryPull" | "readOutsideArmListed"> {
  return {
    openPullRequestsQueryArgs: (repository) => ["fake-open-pull-nodes", repository],
    readOpenPullNodes: () => openPulls(world).filter((pull) => (pull.baseRefName ?? "main") === "main").map((pull): OpenPullNode => armedNodeOf(world, pull.number)),
    isMergedPull: ({ number }) => pullOf(world, number).merged,
    isArmedPull: ({ number }) => armedFromApi(armedNodeOf(world, number)),
    isCrossRepositoryPull: ({ number }) => pullOf(world, number).isCrossRepository ?? false,
    readOutsideArmListed: () => openPulls(world).map((pull) => ({ number: pull.number, state: "OPEN", isDraft: pull.isDraft, baseRefName: pull.baseRefName ?? "main", isCrossRepository: pull.isCrossRepository ?? false,
      reviewDecision: pull.reviewDecision ?? "", labels: pull.labels.map((name) => ({ name })) })),
  };
}

function sweepFactsOperation(world: FakeRowsWorld): Pick<CodeHostRows, "readSweepFacts"> {
  return {
    readSweepFacts: ({ repo, number }) => {
      callOf(world)(`readSweepFacts ${repo}#${number}`);
      const pull = pullOf(world, number);
      return { labels: [...pull.labels], author: pull.author ?? "", prBody: pull.body, head: pull.headRefOid ?? `head-${pull.number}`, checkRunCount: pull.checkRuns?.length ?? 0 };
    },
  };
}
