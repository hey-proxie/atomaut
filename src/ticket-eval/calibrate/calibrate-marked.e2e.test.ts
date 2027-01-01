/**
 * `atomaut eval calibrate` on a case that cannot be scored: it is measured again when asked, marked with its reason, and published.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { NO_SANDBOX } from "../run/run.test.support.ts";
import { calibrateWorld, OLD, scoringOf, scoringWorld, writeOldScoring, writeScoredCase } from "../run/scoring/scoring.test.support.ts";
import type { Table } from "./calibrate.types.ts";

const skip = NO_SANDBOX;

test("a case whose ticket's test fails is measured again with --again, marked, and named in the table", { skip }, async () => {
  const world = scoringWorld();
  writeScoredCase(world, "ABC-2", "withHostTest");
  writeOldScoring(world, "ABC-2");
  const out = join(world.root, "table");
  const { code, printed } = await calibrateWorld(world, ["--again", "--out", out]);
  assert.equal(code, 0);
  assert.notEqual(scoringOf(world, "ABC-2")?.measuredAt, OLD);
  assert.equal(scoringOf(world, "ABC-2")?.reason, "a test of the ticket was set aside: sum.test.mjs > sum adds on the host");
  assert.match(printed, /0 of 1 cases are scorable\. 2 tests were set aside/);
  const table = JSON.parse(readFileSync(join(out, "result.json"), "utf8")) as Table;
  assert.deepEqual(table.rows.map(({ ticket, scorable }) => [ticket, scorable]), [["ABC-2", false]]);
  assert.deepEqual(table.rows[0].setAside.find(({ title }) => title === "needs the host"), { file: "host.test.mjs", title: "needs the host", kind: "failed", need: "not-named" });
});
