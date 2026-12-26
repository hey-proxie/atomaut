// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- the code host, the reviewer, herdr and the clock are all injected fakes; nothing is spawned
/** HEY-194: a watch pass that acted on the code host and then finds its run handed a round keeps what it did, so the next watch does not ask the arm bot or rerun the check again at the same head. */
import { test } from "node:test";
import assert from "node:assert/strict";
import type { FakePull } from "../../plugins/fakes/code-host.ts";
import { APPROVED, ARMED, endRoundAndWatch, failSecond, HEAD_2, handRoundAfter, JOB, PAST_ARM_WAIT_MINUTES, withSecondPull } from "../pool/standoff/pool-second-pull-fixture.ts";
import { clock, MINUTE, standoffRun } from "../pool/standoff/pool-standoff-fixture.ts";
import { respond } from "../queue/queue-transitions.ts";
import type { HostCall } from "./index.types.ts";

/** NBF-1 with a second pull request that reads `second`, watched once. */
async function runWithSecondPull(second: Partial<FakePull>) {
  const run = withSecondPull(await standoffRun(), second);
  await run.watch();
  return run;
}

test("HEY-194: an arm bot ask made in a pass that ends with no hand-off is recorded (the control of the next test)", async () => {
  const run = await runWithSecondPull(APPROVED);
  clock.ms += PAST_ARM_WAIT_MINUTES * MINUTE;
  await run.watch();
  assert.deepEqual(run.host.stackMerges.requests, [ARMED]);
  assert.deepEqual(run.entry().queueHeads?.[run.second], { head: HEAD_2, step: "asked", removals: 0, armAskedAt: clock.ms });
});

test("HEY-194: an arm bot ask made in a pass whose run is handed a round while its reviewer is read is kept, and is not made again", async () => {
  const run = await runWithSecondPull(APPROVED);
  clock.ms += PAST_ARM_WAIT_MINUTES * MINUTE;
  handRoundAfter(run, "readReviewState");
  await run.watch();
  const askedAt = clock.ms;
  assert.equal(run.entry().phase, "queued");
  assert.deepEqual(run.host.stackMerges.requests, [ARMED]);
  assert.deepEqual(run.entry().queueHeads?.[run.second], { head: HEAD_2, step: "asked", removals: 0, armAskedAt: askedAt });
  await endRoundAndWatch(run, PAST_ARM_WAIT_MINUTES);
  assert.deepEqual(run.host.stackMerges.requests, [ARMED]);
  assert.equal(run.entry().queueHeads?.[run.second]?.armAskedAt, askedAt);
});

test("HEY-194: a rerun of a red check made in a pass that ends with no hand-off is recorded (the control of the next test)", async () => {
  const run = await runWithSecondPull({});
  failSecond(run);
  await run.watch();
  assert.deepEqual(run.host.checksAndClaims.reruns, [[JOB]]);
  assert.equal(run.entry().checkHeads?.[run.second]?.head, HEAD_2);
  assert.equal(run.entry().checkHeads?.[run.second]?.step, "rerun");
});

test("HEY-194: a rerun of a red check made in a pass whose run is handed a round right after it is kept, and is not made again", async () => {
  const run = await runWithSecondPull({});
  failSecond(run);
  handRoundAfter(run, "rerunFailedChecks");
  await run.watch();
  assert.equal(run.entry().phase, "queued");
  assert.deepEqual(run.host.checksAndClaims.reruns, [[JOB]]);
  assert.equal(run.entry().checkHeads?.[run.second]?.head, HEAD_2);
  assert.equal(run.entry().checkHeads?.[run.second]?.step, "rerun");
  await endRoundAndWatch(run, 1);
  assert.deepEqual(run.host.checksAndClaims.reruns, [[JOB]]);
});

test("HEY-194: a record the run's round set for the same pull request while the pass read is not overwritten by the pass", async () => {
  const run = await runWithSecondPull({});
  failSecond(run);
  const named = { head: HEAD_2, step: "named" as const, note: "set by the round" };
  const host = run.host as unknown as Record<string, HostCall>;
  const call = host.rerunFailedChecks.bind(run.host);
  host.rerunFailedChecks = async (...arguments_: unknown[]): Promise<unknown> => {
    const answer = await call(...arguments_);
    const handed = respond(run.fixture.store.get(), "NBF-1", { now: clock.ms });
    run.fixture.store.set({ ...handed, entries: handed.entries.map((each) => ({ ...each, checkHeads: { ...each.checkHeads, [run.second]: named } })) });
    return answer;
  };
  await run.watch();
  assert.equal(run.entry().phase, "queued");
  assert.deepEqual(run.entry().checkHeads?.[run.second], named);
});
