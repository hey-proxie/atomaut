/**
 * `atomaut eval calibrate` over a real repository, sandbox and processes: what it writes, that it proves it, and that it asks for no builder.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { leftIn, NO_SANDBOX } from "../run/run.test.support.ts";
import type { RunHost } from "../run/run.types.ts";
import { calibrateWorld, scoringOf, scoringWorld, writeScoredCase } from "../run/scoring.test.support.ts";
import type { Table } from "./calibrate.types.ts";

const skip = NO_SANDBOX;

test("a case is sorted and proved, a case whose ticket's test fails is marked, and no builder is asked for", { skip }, async () => {
  const world = scoringWorld();
  writeScoredCase(world, "ABC-1");
  writeScoredCase(world, "ABC-2", "withHostTest");
  const host: RunHost = { ...world.host, get claude(): string { throw new Error("a calibration asked for the builder"); } };
  const out = join(world.root, "table");
  const { code, printed } = await calibrateWorld(world, ["--out", out], host);
  assert.equal(code, 0);
  const scored = scoringOf(world, "ABC-1");
  assert.deepEqual(scored?.targets, [{ file: "sum.test.mjs", title: "sum adds" }]);
  assert.deepEqual(scored?.guards, [{ file: "double.test.mjs", title: "double doubles" }]);
  assert.deepEqual(scored?.setAside, [{ file: "host.test.mjs", title: "needs the host", kind: "failed" }]);
  assert.deepEqual(scored?.testFiles, ["double.test.mjs", "host.test.mjs", "sum.test.mjs"]);
  assert.deepEqual(scored?.cleanFiles, ["", "double.test.mjs", "host.test.mjs", "sum.test.mjs"]);
  assert.deepEqual([scored?.reason, scored?.proof], [null, { merged: "passed", base: "failed" }]);
  assert.equal(scoringOf(world, "ABC-2")?.reason, "a test of the ticket was set aside: sum.test.mjs > sum adds on the host");
  assert.match(printed, /1 of 2 cases are scorable\. 3 tests were set aside/);
  const table = JSON.parse(readFileSync(join(out, "result.json"), "utf8")) as Table;
  assert.deepEqual(table.rows.map(({ ticket, scorable }) => [ticket, scorable]), [["ABC-1", true], ["ABC-2", false]]);
  assert.deepEqual(leftIn(world), []);

  const measuredAt = scored?.measuredAt;
  await calibrateWorld(world);
  assert.equal(scoringOf(world, "ABC-1")?.measuredAt, measuredAt);
  await calibrateWorld(world, ["--again", "--case", "ABC-1"]);
  assert.notEqual(scoringOf(world, "ABC-1")?.measuredAt, measuredAt);
});
