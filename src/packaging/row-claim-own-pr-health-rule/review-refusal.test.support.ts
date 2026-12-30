/** The fixtures the tests of `review-refusal.test.ts` share with the tests moved out of it. */

import { fakeWorld, HELD_BODY, heldRow, pullOf, REFUSED_HEAD } from "./own-pr-health-fixture.ts";

/**
 * A world where `worker-tooling` holds row 2083 (the claim being 2126), whose pull request 2107 is `state` and is read as `reviewDecision`.
 * @param state the state of pull request 2107
 */
export function reviewWorld(state: "OPEN" | "MERGED" | "CLOSED" = "OPEN") {
  const world = fakeWorld();
  heldRow({ world, session: "worker-tooling", number: 2083, over: { body: HELD_BODY } });
  pullOf(world, 2107, { state, closes: [2083], headRefOid: REFUSED_HEAD, reviewDecision: "CHANGES_REQUESTED" });
  return world;
}

/** The text GitHub returned for #2254's query, verbatim from the row's Open-check. */
export const NODE_LIMIT = "GraphQL: By the time this query traverses to the authors connection, it is requesting up to "
  + "1,000,000 possible nodes which exceeds the maximum limit of 500,000.";
