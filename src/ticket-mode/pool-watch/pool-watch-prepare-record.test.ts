// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- the code host, the reviewer, herdr and the clock are all injected fakes; nothing is spawned
/** HEY-252: a watch pass that asked the arm bot or reran a red check, and whose run is handed a round while the stand-off is prepared, keeps what it did, so the next watch does not do it again at the same head. */
import { test } from "node:test";
import assert from "node:assert/strict";
import type { FakePull } from "../../plugins/fakes/code-host.ts";
import { contestedRun } from "../pool/standoff/pool-contested-fixture.ts";
import { APPROVED, ARMED, endRoundAndWatch, failSecond, HEAD_2, handRoundAfter, JOB, PAST_ARM_WAIT_MINUTES, withSecondPull } from "../pool/standoff/pool-second-pull-fixture.ts";
import { clock, MINUTE } from "../pool/standoff/pool-standoff-fixture.ts";

const FIRST_WATCH_MINUTE = 45;

type Run = Awaited<ReturnType<typeof contestedRunWithSecondPull>>;

/** NBF-1 whose worker contested the block on its first pull request, with a second pull request that reads `second`, watched once before the block is stale, and the clock then past the arm wait. */
async function contestedRunWithSecondPull(second: Partial<FakePull>) {
  const contested = await contestedRun("The limit in the plan is 400 KB, so the code stays.");
  clock.ms = FIRST_WATCH_MINUTE * MINUTE;
  const run = withSecondPull(contested, second);
  await run.watch();
  clock.ms += PAST_ARM_WAIT_MINUTES * MINUTE;
  return run;
}

function assertArmAskRecorded(run: Run, askedAt: number): void {
  assert.deepEqual(run.host.stackMerges.requests, [ARMED]);
  assert.deepEqual(run.entry().queueHeads?.[run.second], { head: HEAD_2, step: "asked", removals: 0, armAskedAt: askedAt });
}

function assertRerunRecorded(run: Run): void {
  assert.deepEqual(run.host.checksAndClaims.reruns, [[JOB]]);
  assert.equal(run.entry().checkHeads?.[run.second]?.head, HEAD_2);
  assert.equal(run.entry().checkHeads?.[run.second]?.step, "rerun");
}

test("HEY-252: an arm bot ask made in a pass that prepares a stand-off with no hand-off is recorded (the control of the next test)", async () => {
  const run = await contestedRunWithSecondPull(APPROVED);
  await run.watch();
  assert.equal(run.entry().phase, "queued");
  assertArmAskRecorded(run, clock.ms);
});

test("HEY-252: an arm bot ask made in a pass whose run is handed a round while the stand-off is prepared is kept, and is not made again", async () => {
  const run = await contestedRunWithSecondPull(APPROVED);
  const wasHanded = handRoundAfter(run, "readReplies");
  await run.watch();
  const askedAt = clock.ms;
  assert.ok(wasHanded());
  assert.equal(run.entry().phase, "queued");
  assertArmAskRecorded(run, askedAt);
  await endRoundAndWatch(run, PAST_ARM_WAIT_MINUTES);
  assert.deepEqual(run.host.stackMerges.requests, [ARMED]);
  assert.equal(run.entry().queueHeads?.[run.second]?.armAskedAt, askedAt);
});

test("HEY-252: a rerun of a red check made in a pass that prepares a stand-off with no hand-off is recorded (the control of the next test)", async () => {
  const run = await contestedRunWithSecondPull({});
  failSecond(run);
  await run.watch();
  assert.equal(run.entry().phase, "queued");
  assertRerunRecorded(run);
});

test("HEY-252: a rerun of a red check made in a pass whose run is handed a round while the stand-off is prepared is kept, and is not made again", async () => {
  const run = await contestedRunWithSecondPull({});
  failSecond(run);
  const wasHanded = handRoundAfter(run, "readReplies");
  await run.watch();
  assert.ok(wasHanded());
  assert.equal(run.entry().phase, "queued");
  assertRerunRecorded(run);
  await endRoundAndWatch(run, PAST_ARM_WAIT_MINUTES);
  assert.deepEqual(run.host.checksAndClaims.reruns, [[JOB]]);
});
