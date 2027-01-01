/**
 * What closing a run removes. No program is started here.
 */
import assert from "node:assert/strict";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { openLiveRun, runsDirectory, sweepCrashedRuns } from "./leftovers.ts";

test("closing a run removes its folders and its record", () => {
  const root = temporaryDirectory("atomaut-test-leftovers-");
  const work = join(root, "atomaut-eval-work");
  mkdirSync(work);
  const record = join(runsDirectory(root), "run-1-1");
  const live = openLiveRun(record, [work]);
  live.close();
  assert.deepEqual([existsSync(work), existsSync(record)], [false, false]);
});

test("a run folder that holds its results keeps them when its record goes", () => {
  const record = join(temporaryDirectory("atomaut-test-leftovers-"), "run-1-1");
  const live = openLiveRun(record, []);
  writeFileSync(join(record, "results.json"), "{}");
  live.close();
  assert.deepEqual([existsSync(join(record, "results.json")), existsSync(join(record, "live.json"))], [true, false]);
});

test("a state directory with no run has nothing to sweep", () => {
  assert.deepEqual(sweepCrashedRuns(temporaryDirectory("atomaut-test-leftovers-")), []);
});
