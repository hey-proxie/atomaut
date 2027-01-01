/**
 * `atomaut eval run` on a case that is not scorable, and on one never calibrated.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { evaluate, NO_SANDBOX, reasonsOf, versionsOf } from "../run.test.support.ts";
import { scoringWorld, writeOldScoring, writeScoredCase } from "./scoring.test.support.ts";

const skip = NO_SANDBOX;

test("a case that is not scorable has no trial judged, and a live run on a case never calibrated is refused", { skip }, async () => {
  const world = scoringWorld();
  writeScoredCase(world, "ABC-2", "withHostTest");
  await assert.rejects(evaluate(world, [...versionsOf(world), "--live", "--max-usd", "1"], { ...world.host, isLiveOn: () => true }), /not calibrated: ABC-2/);
  writeOldScoring(world, "ABC-2", "a test of the ticket was set aside");
  const { results } = await evaluate(world, [...versionsOf(world), "--fake", "true"]);
  const reason = "not scorable: a test of the ticket was set aside";
  assert.deepEqual(reasonsOf(results), [reason, reason]);
  assert.deepEqual(results.scoring, { calibrated: 1, scorable: 0, setAside: 1 });
});
