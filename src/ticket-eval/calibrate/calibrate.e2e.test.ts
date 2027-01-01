/**
 * `atomaut eval calibrate` over a real repository, sandbox and processes: what it writes, that it proves it, and that it asks for no builder.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { leftIn, NO_SANDBOX } from "../run/run.test.support.ts";
import type { RunHost } from "../run/run.types.ts";
import { calibrateWorld, scoringOf, scoringWorld, writeScoredCase } from "../run/scoring/scoring.test.support.ts";

const skip = NO_SANDBOX;

test("a case is sorted and proved, no builder is asked for, and it is not measured twice", { skip }, async () => {
  const world = scoringWorld();
  writeScoredCase(world, "ABC-1");
  const host: RunHost = { ...world.host, get claude(): string { throw new Error("a calibration asked for the builder"); } };
  const { code } = await calibrateWorld(world, [], host);
  assert.equal(code, 0);
  const scored = scoringOf(world, "ABC-1");
  assert.deepEqual(scored?.targets, [{ file: "sum.test.mjs", title: "sum adds" }]);
  assert.deepEqual(scored?.guards, [{ file: "double.test.mjs", title: "double doubles" }]);
  assert.deepEqual(scored?.setAside, [{ file: "host.test.mjs", title: "needs the host", kind: "failed", error: "Failed" }]);
  assert.deepEqual(scored?.testFiles, ["double.test.mjs", "host.test.mjs", "sum.test.mjs"]);
  assert.deepEqual(scored?.cleanFiles, ["", "double.test.mjs", "host.test.mjs", "sum.test.mjs"]);
  assert.deepEqual([scored?.reason, scored?.proof], [null, { merged: "passed", base: "failed" }]);
  assert.deepEqual(leftIn(world), []);

  await calibrateWorld(world);
  assert.equal(scoringOf(world, "ABC-1")?.measuredAt, scored?.measuredAt);
});

test("a test that failed only in a later run keeps the error line of that run", { skip }, async () => {
  const world = scoringWorld();
  writeScoredCase(world, "ABC-1", "withFlakyTest");
  await calibrateWorld(world);
  const flips = scoringOf(world, "ABC-1")?.setAside.find(({ title }) => title === "flips");
  assert.deepEqual(flips, { file: "flaky.test.mjs", title: "flips", kind: "unsteady", error: "the second run" });
});
