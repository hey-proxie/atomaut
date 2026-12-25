// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- the code host, the reviewer, herdr and the clock are all injected fakes; nothing is spawned
/** HEY-132: a watch that starts a stand-off round keeps what the same pass did about the run's other pull requests, an arm bot ask and a rerun of a red check, so neither is made again at the same head. */
import { test } from "node:test";
import assert from "node:assert/strict";
import type { FakePull } from "../../../plugins/fakes/code-host.ts";
import type { MergeFlow } from "../../../plugins/contracts/code-host.types.ts";
import type { Outcome } from "../../queue/queue-entries-and-outcomes.ts";
import { clock, MINUTE, REPO, settled, standoffRun } from "./pool-standoff-fixture.ts";

const HEAD_2 = "h2";
const PAST_ARM_WAIT_MINUTES = 16;
const ARMED = { repo: REPO, number: 2 };
const FLOW: MergeFlow = { autoMerge: true, armWorkflow: true, defaultBranch: "main", private: false, mergeBot: false };
const APPROVED: Partial<FakePull> = { feedback: { reviewDecision: "approved", verdictAtHead: "approved", armed: false }, queue: { queued: false, removals: [] } };
const JOB = `https://github.com/${REPO}/actions/runs/7/job/8`;

/** `minutes` later the re-review of the first pull request of `run` is refused, so the next watch routes its stand-off. */
async function openStandoffAfter(run: Awaited<ReturnType<typeof runWithSecondPull>>, minutes: number) {
  clock.ms += minutes * MINUTE;
  await run.startRereview("Fixed in the description.");
  await run.refuseRereview();
}

/** NBF-1 with the pull request its reviewer blocks and a second one that reads `second`, watched once before any stand-off is open. The queue is paused, so a round a watch queues stays queued. */
async function runWithSecondPull(second: Partial<FakePull>) {
  const run = await standoffRun();
  const { url } = run.host.seedPull(REPO, 2, { head: HEAD_2, settled: true, trust: "inside", ...second });
  run.host.seedMergeFlow(REPO, FLOW);
  const outcome = { kind: "ready-pr", prs: [{ repo: "nbl-ui-netbox", url: run.url }, { repo: "nbl-ui-netbox", url }] } as Outcome;
  run.fixture.store.set({ ...run.fixture.store.get(), paused: true, entries: [{ ...run.entry(), outcome }] });
  const watch = async () => {
    await run.pool.watchFeedback();
    await settled();
  };
  await watch();
  return { ...run, second: url, watch };
}

test("HEY-132: an arm bot ask made in the pass that starts a stand-off round is kept, and is not made again at the same head", async () => {
  const run = await runWithSecondPull(APPROVED);
  await openStandoffAfter(run, PAST_ARM_WAIT_MINUTES);
  await run.watch();
  const askedAt = clock.ms;
  assert.equal(run.entry().phase, "queued");
  assert.equal(run.entry().standoff?.stage, "worker");
  assert.deepEqual(run.host.stackMerges.requests, [ARMED]);
  assert.deepEqual(run.entry().queueHeads?.[run.second], { head: HEAD_2, step: "asked", removals: 0, armAskedAt: askedAt });
  run.endRound();
  await run.watch();
  clock.ms += PAST_ARM_WAIT_MINUTES * MINUTE;
  await run.watch();
  assert.deepEqual(run.host.stackMerges.requests, [ARMED]);
  assert.equal(run.entry().queueHeads?.[run.second]?.armAskedAt, askedAt);
});

test("HEY-132: a rerun of a red check made in the pass that starts a stand-off round is kept, and is not made again at the same head", async () => {
  const run = await runWithSecondPull({});
  await openStandoffAfter(run, 1);
  run.host.checksAndClaims.logs.set(JOB, "error: the suite failed");
  run.host.pullAt(run.second)!.feedback = { failing: ["test"], failures: [{ name: "test", detailsUrl: JOB }] };
  await run.watch();
  assert.equal(run.entry().standoff?.stage, "worker");
  assert.deepEqual(run.host.checksAndClaims.reruns, [[JOB]]);
  assert.equal(run.entry().checkHeads?.[run.second]?.head, HEAD_2);
  assert.equal(run.entry().checkHeads?.[run.second]?.step, "rerun");
  run.endRound();
  await run.watch();
  assert.deepEqual(run.host.checksAndClaims.reruns, [[JOB]]);
});
