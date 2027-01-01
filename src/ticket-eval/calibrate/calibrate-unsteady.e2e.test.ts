/**
 * A test whose result changes between the runs of a calibration, over a real repository, sandbox and processes.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { NO_SANDBOX } from "../run/run.test.support.ts";
import { calibrateWorld, scoringOf, scoringWorld, writeScoredCase } from "../run/scoring/scoring.test.support.ts";

const skip = NO_SANDBOX;

test("a test that failed only in a later run keeps the error line of that run", { skip }, async () => {
  const world = scoringWorld();
  writeScoredCase(world, "ABC-1", "withFlakyTest");
  await calibrateWorld(world);
  const flips = scoringOf(world, "ABC-1")?.setAside.find(({ title }) => title === "flips");
  assert.deepEqual(flips, { file: "flaky.test.mjs", title: "flips", kind: "unsteady", error: "the second run" });
});
