/** The reads of pull requests (their checks and review decision) and of REST paths, which answer promises. */

import { present } from "../../../../lib/present.ts";
import type { CodeHostRows } from "../../../contracts/code-host-rows.types.ts";
import type { FakeRowsWorld } from "../../code-host-rows-world/index.types.ts";
import { isClosedUnmerged } from "../../pulls/pull-closed.ts";
import { restDocumentOf } from "./rest-documents.ts";

export function pullOperations(world: FakeRowsWorld): Pick<CodeHostRows, "openPullChecksAsync" | "restGetAsync" | "pullReviewDecisionAsync"> {
  return {
    openPullChecksAsync: async ({ limit }) => world.pulls.values().filter((pull) => !pull.merged && !isClosedUnmerged(pull)).toArray().slice(0, limit)
      .map((pull) => ({ number: pull.number, labels: pull.labels.map((name) => ({ name })), ...(pull.rollup && { statusCheckRollup: pull.rollup }) })),
    restGetAsync: async ({ path }) => structuredClone(restDocumentOf(world, path)),
    pullReviewDecisionAsync: async ({ number }) => reviewDecisionOf(world, number),
  };
}

function reviewDecisionOf(world: FakeRowsWorld, number: number) {
  if (!world.pulls.has(number)) throw new Error(`the fake holds no pull request #${number}`);
  return world.reports.messaging.reviewDecisions.get(number) ?? present(world.pulls.get(number), "the fake pull request with that number").reviewDecision ?? null;
}
