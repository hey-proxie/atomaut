// eslint-disable-next-line clean-code-book/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- the code host, the reviewer, herdr and the clock are all injected fakes; nothing is spawned
/** HEY-194: a watch pass that acted on the code host and then finds its run handed a round keeps what it did, so the next watch does not ask the arm bot or rerun the check again at the same head. */
import { test } from "node:test";
import assert from "node:assert/strict";
import type { FakePull } from "../plugins/fakes/code-host.ts";
import type { MergeFlow } from "../plugins/contracts/code-host.ts";
import type { Outcome } from "./queue/queue-entries-and-outcomes.ts";
import { respond } from "./queue/queue-transitions.ts";
import { clock, MINUTE, REPO, settled, standoffRun } from "./pool-standoff-fixture.ts";

const HEAD_2 = "h2";
const PAST_ARM_WAIT_MINUTES = 16;
const ARMED = { repo: REPO, number: 2 };
const FLOW: MergeFlow = { autoMerge: true, armWorkflow: true, defaultBranch: "main", private: false, mergeBot: false };
const APPROVED: Partial<FakePull> = { feedback: { reviewDecision: "approved", verdictAtHead: "approved", armed: false }, queue: { queued: false, removals: [] } };
const JOB = `https://github.com/${REPO}/actions/runs/7/job/8`;

type Run = Awaited<ReturnType<typeof runWithSecondPull>>;
type HostMethod = "readReviewState" | "rerunFailedChecks";

/** NBF-1 with a second pull request that reads `second`, watched once. The queue is paused, so a round stays queued. */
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

/** The first call of `method` of the fake host of `run` hands the run a round, as a person pressing Respond does, once the call has answered. */
function handRoundAfter(run: Run, method: HostMethod): void {
  const host = run.host as unknown as Record<string, (...args: unknown[]) => Promise<unknown>>;
  const call = host[method].bind(run.host);
  let handed = false;
  host[method] = async (...args: unknown[]): Promise<unknown> => {
    const answer = await call(...args);
    if (!handed) {
      handed = true;
      run.fixture.store.set(respond(run.fixture.store.get(), "NBF-1", clock.ms));
    }
    return answer;
  };
}

/** A check of the second pull request of `run` fails, with a log to read, so the pass reruns it. */
function failSecond(run: Run): void {
  run.host.checksAndClaims.logs.set(JOB, "error: the suite failed");
  const pull = run.host.pullAt(run.second)!;
  pull.feedback = { failing: ["test"], failures: [{ name: "test", detailsUrl: JOB }] };
}

/** Ends the round of `run`, and watches `minutes` later, twice, as the board does. */
async function endRoundAndWatch(run: Run, minutes: number): Promise<void> {
  run.endRound();
  await run.watch();
  clock.ms += minutes * MINUTE;
  await run.watch();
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
  const host = run.host as unknown as Record<string, (...args: unknown[]) => Promise<unknown>>;
  const call = host.rerunFailedChecks.bind(run.host);
  host.rerunFailedChecks = async (...args: unknown[]): Promise<unknown> => {
    const answer = await call(...args);
    const handed = respond(run.fixture.store.get(), "NBF-1", clock.ms);
    run.fixture.store.set({ ...handed, entries: handed.entries.map((each) => ({ ...each, checkHeads: { ...each.checkHeads, [run.second]: named } })) });
    return answer;
  };
  await run.watch();
  assert.equal(run.entry().phase, "queued");
  assert.deepEqual(run.entry().checkHeads?.[run.second], named);
});
