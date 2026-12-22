// eslint-disable-next-line clean-code-book/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- the code host, the reviewer, herdr and the clock are all injected fakes; nothing is spawned
/** HEY-252: a watch pass that asked the arm bot or reran a red check, and whose run is handed a round while the stand-off is prepared, keeps what it did, so the next watch does not do it again at the same head. */
import { test } from "node:test";
import assert from "node:assert/strict";
import type { MergeFlow } from "../plugins/contracts/code-host.ts";
import type { FakePull } from "../plugins/fakes/code-host.ts";
import { contestedRun } from "./pool-contested-fixture.ts";
import { clock, MINUTE, REPO, settled } from "./pool-standoff-fixture.ts";
import type { Outcome } from "./queue/queue-entries-and-outcomes.ts";
import { respond } from "./queue/queue-transitions.ts";

const HEAD_2 = "h2";
const FIRST_WATCH_MINUTE = 45;
const PAST_ARM_WAIT_MINUTES = 16;
const ARMED = { repo: REPO, number: 2 };
const FLOW: MergeFlow = { autoMerge: true, armWorkflow: true, defaultBranch: "main", private: false, mergeBot: false };
const APPROVED: Partial<FakePull> = { feedback: { reviewDecision: "approved", verdictAtHead: "approved", armed: false }, queue: { queued: false, removals: [] } };
const JOB = `https://github.com/${REPO}/actions/runs/7/job/8`;

type Run = Awaited<ReturnType<typeof contestedRunWithSecondPull>>;

/** NBF-1 whose worker contested the block on its first pull request, with a second pull request that reads `second`, watched once before the block is stale. The queue is paused, so a round stays queued. */
async function contestedRunWithSecondPull(second: Partial<FakePull>) {
  const run = await contestedRun("The limit in the plan is 400 KB, so the code stays.");
  clock.ms = FIRST_WATCH_MINUTE * MINUTE;
  const { url } = run.host.seedPull(REPO, 2, { head: HEAD_2, settled: true, trust: "inside", ...second });
  run.host.seedMergeFlow(REPO, FLOW);
  const outcome = { kind: "ready-pr", prs: [{ repo: "nbl-ui-netbox", url: run.url }, { repo: "nbl-ui-netbox", url }] } as Outcome;
  run.fixture.store.set({ ...run.fixture.store.get(), paused: true, entries: [{ ...run.entry(), outcome }] });
  const watch = async () => {
    await run.pool.watchFeedback();
    await settled();
  };
  await watch();
  clock.ms += PAST_ARM_WAIT_MINUTES * MINUTE;
  return { ...run, second: url, watch };
}

/** Hands the run of `run` a round, as a person pressing Respond does, once the replies on its pull request are first read, which the pass does to prepare the stand-off. Answers whether that read has happened. */
function handRoundWhilePreparing(run: Run): () => boolean {
  const { host } = run;
  const readReplies = host.readReplies!.bind(host);
  let handed = false;
  host.readReplies = async (...args) => {
    const answer = await readReplies(...args);
    if (!handed) {
      handed = true;
      run.fixture.store.set(respond(run.fixture.store.get(), "NBF-1", clock.ms));
    }
    return answer;
  };
  return () => handed;
}

/** A check of the second pull request of `run` fails, with a log to read, so the pass reruns it. */
function failSecond(run: Run): void {
  run.host.checksAndClaims.logs.set(JOB, "error: the suite failed");
  const pull = run.host.pullAt(run.second)!;
  pull.feedback = { failing: ["test"], failures: [{ name: "test", detailsUrl: JOB }] };
}

/** Ends the round of `run`, and watches, then watches again past the arm wait, as the board does. */
async function endRoundAndWatch(run: Run): Promise<void> {
  run.endRound();
  await run.watch();
  clock.ms += PAST_ARM_WAIT_MINUTES * MINUTE;
  await run.watch();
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
  const wasHanded = handRoundWhilePreparing(run);
  await run.watch();
  const askedAt = clock.ms;
  assert.ok(wasHanded());
  assert.equal(run.entry().phase, "queued");
  assertArmAskRecorded(run, askedAt);
  await endRoundAndWatch(run);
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
  const wasHanded = handRoundWhilePreparing(run);
  await run.watch();
  assert.ok(wasHanded());
  assert.equal(run.entry().phase, "queued");
  assertRerunRecorded(run);
  await endRoundAndWatch(run);
  assert.deepEqual(run.host.checksAndClaims.reruns, [[JOB]]);
});
