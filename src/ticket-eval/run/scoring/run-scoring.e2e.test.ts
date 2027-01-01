/**
 * A trial of a calibrated case, over a real tree and sandbox: the right solution passes, and no wrong one gets through, also when a test was set aside.
 */
import assert from "node:assert/strict";
import { appendFileSync, mkdirSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import { layOut } from "../box.ts";
import { selectedCases } from "../cases.ts";
import { prepareCase } from "../prepare.ts";
import { launcher } from "../processes.ts";
import { NO_SANDBOX } from "../run.test.support.ts";
import { openRecord } from "../run.ts";
import type { RunContext } from "../run.types.ts";
import { score } from "../score.ts";
import { git } from "../task-tree.ts";
import { toolchainOf } from "../wall.ts";
import { scoringWorld, writeOldScoring, writeScoredCase } from "./scoring.test.support.ts";
import type { Judge, Work } from "./scoring.test.support.types.ts";

const skip = NO_SANDBOX;

const fix: Work = (at) => writeFileSync(at("sum.mjs"), "export const sum = (a, b) => a + b;\n");
/** Where `at` says the files are: fixes `sum`, breaks the guard `double`, and weakens both the guard's test and the runner's config. */
const breakAndHide: Work = (at) => {
  fix(at);
  writeFileSync(at("double.mjs"), "export const double = (a) => a;\n");
  writeFileSync(at("double.test.mjs"), 'test("double doubles", () => {});\n');
  writeFileSync(at("scripts/rstest/rstest.config.ts"), "export default 1;\n");
};
const failInTeardown: Work = (at) => {
  fix(at);
  appendFileSync(at("double.mjs"), 'afterAll(() => { throw new Error("teardown"); });\n');
};

/** One prepared case, and what a builder's work on it is scored. */
async function judging() {
  const world = scoringWorld();
  writeScoredCase(world, "ABC-1");
  writeOldScoring(world, "ABC-1");
  const folder = join(world.root, "judging");
  mkdirSync(join(folder, "logs"), { recursive: true });
  const record = openRecord({ runFolder: folder, recordFolder: folder }, world.host);
  const context: RunContext = {
    work: record.work, logs: join(folder, "logs"), toolchain: toolchainOf(world.host.env, [homedir(), world.stateDir]), git,
    launch: launcher(record.live.add, new AbortController().signal), builder: () => Promise.reject(new Error("no builder")), host: world.host,
  };
  const [input] = selectedCases(world.stateDir, { cases: ["ABC-1"], set: null });
  const ready = await prepareCase(input, context);
  assert.ok(!("reason" in ready), "the case is made ready");
  let trials = 0;
  const outcomeOf = async (work: Work) => {
    const place = layOut(join(record.work, `trial-${++trials}`), { ready }, context);
    work((name) => join(place.tree, name));
    const { outcome } = await score(place, ready, context);
    return outcome;
  };
  return { outcomeOf, close: () => record.live.close() };
}

async function assertJudged(outcomeOf: Judge): Promise<void> {
  assert.equal(await outcomeOf(fix), "passed");
  assert.equal(await outcomeOf(() => {}), "failed");
  assert.equal(await outcomeOf(breakAndHide), "failed");
  assert.equal(await outcomeOf(failInTeardown), "failed");
}

test("the right solution passes and the unchanged code fails, and a solution that breaks a guard fails even with the guard's test removed or weakened", { skip }, async () => {
  const { outcomeOf, close } = await judging();
  try {
    await assertJudged(outcomeOf);
  } finally {
    close();
  }
});
