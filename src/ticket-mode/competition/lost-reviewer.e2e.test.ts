import assert from "node:assert/strict";
import { test } from "node:test";

import type { Reviewer } from "./review/review.types.ts";
import { NO_SANDBOX, stageHost, stageWorld } from "./stage.test.support.ts";
import { runStage } from "./stage.ts";

/** The first program asked gets no answer, so its reviewer is asked nothing more. */
const ONE_LOST_AND_THE_OTHERS_THREE = 4;

test("HEY-641: a reviewer lost to its provider counts for nobody, and the other decides", { skip: NO_SANDBOX }, async () => {
  let programs = 0;
  const reviewer: Reviewer = ({ prompt }) => {
    const answer = prompt.includes("Review each one") ? '{"findings":[]}' : "ANSWER: tie";
    return Promise.resolve({ said: ++programs === 1 ? null : answer, usd: 0.01, tokens: 5 });
  };
  const world = stageWorld();
  const result = await runStage(world.request, stageHost(world, { fake: 'echo "// by $EVAL_TREE" >> "$EVAL_TREE/sum.mjs"', reviewer }));
  assert.match(result.reason, /^the reviewers call the candidates equal/);
  assert.equal(programs, ONE_LOST_AND_THE_OTHERS_THREE);
});
