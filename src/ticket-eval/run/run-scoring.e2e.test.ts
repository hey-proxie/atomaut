/**
 * `atomaut eval run` on calibrated cases: the right solution passes, and no wrong one gets through, also when a test was set aside.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { evaluate, NO_SANDBOX, reasonsOf, versionsOf } from "./run.test.support.ts";
import { BREAK_DOUBLE, calibrateWorld, FIX_SUM, scoringWorld, writeScoredCase } from "./scoring.test.support.ts";

const skip = NO_SANDBOX;

/** The better arm's builder does `work`; the plain arm's does nothing. */
const whenBetter = (work: string) => `if grep -q better "$EVAL_TICKET_DIR/brief.md"; then ${work}; fi`;

test("the right solution passes and the unchanged code fails, and a solution that breaks a guard fails even with the guard's test removed or weakened", { skip }, async () => {
  const world = scoringWorld();
  writeScoredCase(world, "ABC-1");
  await calibrateWorld(world);
  const outcomes = async (work: string) => {
    const { results } = await evaluate(world, [...versionsOf(world), "--fake", whenBetter(work)]);
    assert.deepEqual(results.scoring, { calibrated: 1, scorable: 1, setAside: 1 });
    return results.trials.map(({ arm, outcome }) => `${arm} ${outcome}`).toSorted((a, b) => a.localeCompare(b));
  };
  assert.deepEqual(await outcomes(FIX_SUM), ["baseline failed", "candidate passed"]);
  const broken = `${FIX_SUM}; ${BREAK_DOUBLE}`;
  const weakened = `echo 'test("double doubles", () => {});' > "$EVAL_TREE/double.test.mjs"; echo 'export default 1;' > "$EVAL_TREE/scripts/rstest/rstest.config.ts"`;
  assert.deepEqual(await outcomes(`${broken}; ${weakened}`), ["baseline failed", "candidate failed"]);
  for (const outside of ['afterAll(() => { throw new Error("teardown"); });', 'Promise.reject(new Error("unhandled"));']) {
    assert.deepEqual(await outcomes(`${FIX_SUM}; echo '${outside}' >> "$EVAL_TREE/double.mjs"`), ["baseline failed", "candidate failed"], outside);
  }
});

test("a case that is not scorable has no trial judged, and a live run on a case never calibrated is refused", { skip }, async () => {
  const world = scoringWorld();
  writeScoredCase(world, "ABC-2", "withHostTest");
  await assert.rejects(evaluate(world, [...versionsOf(world), "--live", "--max-usd", "1"], { ...world.host, isLiveOn: () => true }), /not calibrated: ABC-2/);
  await calibrateWorld(world);
  const { results } = await evaluate(world, [...versionsOf(world), "--fake", whenBetter(FIX_SUM)]);
  const reason = "not scorable: a test of the ticket was set aside: sum.test.mjs > sum adds on the host";
  assert.deepEqual(reasonsOf(results), [reason, reason]);
});
