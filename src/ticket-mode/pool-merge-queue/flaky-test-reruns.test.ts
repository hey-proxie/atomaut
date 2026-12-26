// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- the code host, herdr and the clock are all injected fakes; nothing is spawned
import { TEARDOWN_JOB_LOG } from "../check-failures/fixture.ts";
import { test } from "node:test";
import type { CiRun, PullFeedback, QueueRemoval } from "../../plugins/contracts/code-host.ts";
import { queueNote } from "../board-view/run-reason.ts";
import { answerQueue } from "./pool-merge-queue.ts";
import { boardLogOf } from "../board-log/board-log-capture.ts";
import { REPO, URL, HEAD, RUN, RUN_URL, MIDDLEWARE, GATE, STEP, stamped, ETARGET, RUNNER_LOST, removal, failure, feedback, removedFrom, entryWith, asked, watching, seedQueue, readyPr, ARMED, lost, finishedRun, noRound, world } from "./merge-queue-fixture.ts";
import type { WorldOptions } from "./merge-queue-fixture.types.ts";
import assert from "node:assert/strict";

const FLAKY_TEST = "src/pages-return.test.tsx > a ticket request's Stop waits for the instance's own answer";
/** The tail of the `middleware` job's log with the test that failed, as the runner prints it. */
const UI_TEST = stamped(["##[group]Run pnpm --dir ui test", `FAIL  ${FLAKY_TEST}`, "AssertionError: expected the Stop button to be disabled", "##[error]Process completed with exit code 1."]);
/** The line a round quotes the failing test on. */
const FAILING_TEST_LINE = new RegExp(`^The failing test in middleware: ${RegExp.escape(FLAKY_TEST)}$`, "m");
const RETRYING = "ejected from the merge queue: middleware, retrying";
const RUN_KEY = `${REPO}#${RUN}`;
const rerunOf = (status: CiRun["status"], conclusion: string | null): CiRun => ({ status, conclusion, url: RUN_URL, name: "ci", jobs: null });
const flaky = (over: Pick<WorldOptions, "runs"> = {}) => world({ readsRuns: true, logs: { [MIDDLEWARE]: UI_TEST, [GATE]: stamped(["a job reported 'failure', not success"]) }, ...over });

const MINUTE = 60_000;
const removedRead = (...removals: QueueRemoval[]) => feedback(removedFrom(...removals));

/** A flaky-test world, and the answer to the first removal in it: the record that says the failed jobs were rerun. */
async function afterFirstRemoval() {
  const world = flaky();
  const read = removedRead(removal(0));
  return { ...world, read, first: await answerQueue(world.ctx, entryWith(), [{ url: URL, read }]) };
}

test("A11-371: the first removal for a test the code failed reruns the merge group's failed jobs and asks no worker: the card says it is retrying", async () => {
  const { ctx: context, host } = flaky();
  const answer = await answerQueue(context, entryWith(), [{ url: URL, read: removedRead(removal(0)) }]);
  assert.deepEqual([answer.feedback, answer.conflict], [null, null], "no round");
  assert.deepEqual(host.checksAndClaims.reruns, [[MIDDLEWARE, GATE]], "the failed jobs of the run behind the removal are rerun, once");
  assert.deepEqual(answer.heads[URL], { head: HEAD, step: "retrying", removals: 1, jobs: ["middleware"], retried: true, note: RETRYING,
    retry: { at: 1_000_000, runs: [RUN], candidates: [{ test: FLAKY_TEST, check: "middleware", run: MIDDLEWARE }] } });
  assert.deepEqual(answer.withoutRound, answer.heads, "kept without a round, so the card names it");
  assert.deepEqual(host.stackMerges.requests, [], "and the pull request is not armed before the rerun has passed");
});

test("A11-371: while the rerun runs the record stays; when it passes the test is recorded as a flake and the pull request is armed again, once", async () => {
  const { ctx: context, host, clock, recorded, read, first } = await afterFirstRemoval();
  host.ciRuns.runs.set(RUN_KEY, rerunOf("in_progress", null));
  clock.at += 4 * MINUTE;
  const running = await answerQueue(context, entryWith(first.heads), [{ url: URL, read }]);
  assert.deepEqual([running.heads, running.feedback, host.stackMerges.requests, recorded], [first.heads, null, [], []], "nothing is decided while it runs");
  host.ciRuns.runs.set(RUN_KEY, rerunOf("completed", "success"));
  const passed = await answerQueue(context, entryWith(running.heads), [{ url: URL, read }]);
  assert.equal(passed.feedback, null, "no round");
  assert.deepEqual(host.stackMerges.requests, [ARMED], "the pull request is armed again");
  assert.deepEqual(recorded, [{ test: FLAKY_TEST, check: "middleware", run: MIDDLEWARE, head: HEAD, pull: URL, at: 1_000_000 + 4 * MINUTE }], "the failing test is in the flake log, with its run and head");
  assert.deepEqual(passed.heads[URL], { head: HEAD, step: "rearmed", removals: 1, jobs: ["middleware"], retried: true, rerunPassed: true, rearms: 1, rearmAskedAt: 1_000_000 + 4 * MINUTE,
    note: "removed from the merge queue: middleware passed on rerun; the arm bot was asked to arm it again (1 of 2)" });
  const later = await answerQueue(context, entryWith(passed.heads), [{ url: URL, read }]);
  assert.deepEqual([later.heads, host.stackMerges.requests.length, recorded.length, host.checksAndClaims.reruns.length], [passed.heads, 1, 1, 1], "the next watch arms nothing, records nothing and reruns nothing again");
});

test("A11-371: a second removal at the same head goes to the run, quoting the failing test, and reruns nothing", async () => {
  const { ctx: context, host, clock } = flaky();
  host.ciRuns.runs.set(RUN_KEY, rerunOf("completed", "success"));
  const first = await answerQueue(context, entryWith(), [{ url: URL, read: removedRead(removal(0)) }]);
  clock.at += MINUTE;
  const passed = await answerQueue(context, entryWith(first.heads), [{ url: URL, read: removedRead(removal(0)) }]);
  const second = await answerQueue(context, entryWith(passed.heads), [{ url: URL, read: removedRead(removal(0), removal(1)) }]);
  assert.match(second.feedback ?? "", /^The board reran the failed jobs once and they passed, so it asked the arm bot to queue the pull request again; the queue removed it again\.$/m);
  assert.match(second.feedback ?? "", FAILING_TEST_LINE, "the failing test is quoted");
  assert.deepEqual(second.heads[URL], { head: HEAD, step: "round", removals: 2, jobs: ["middleware"], roundStarted: true, retried: true, rearms: 1, note: "ejected from the merge queue: middleware, sent to the run" });
  assert.deepEqual([host.checksAndClaims.reruns.length, host.stackMerges.requests.length], [1, 1], "one rerun and one arm for the head, however often it is removed");
});

test("A11-371: a rerun that fails again goes to the run, quoting the failing test, once the failure it reran has had time to be replaced", async () => {
  const { ctx: context, host, clock, recorded, read, first } = await afterFirstRemoval();
  host.ciRuns.runs.set(RUN_KEY, rerunOf("completed", "failure"));
  clock.at += MINUTE;
  const stale = await answerQueue(context, entryWith(first.heads), [{ url: URL, read }]);
  assert.deepEqual([stale.heads, stale.feedback], [first.heads, null], "a failure read a minute after the rerun may be the one that was rerun");
  clock.at += 5 * MINUTE;
  const again = await answerQueue(context, entryWith(first.heads), [{ url: URL, read }]);
  assert.match(again.feedback ?? "", /^The board reran the failed jobs and they did not pass\.$/m);
  assert.match(again.feedback ?? "", FAILING_TEST_LINE);
  assert.deepEqual(again.heads[URL], { head: HEAD, step: "round", removals: 1, jobs: ["middleware"], roundStarted: true, retried: true, note: "ejected from the merge queue: middleware, sent to the run" });
  assert.deepEqual([host.stackMerges.requests, recorded, host.checksAndClaims.reruns.length], [[], [], 1], "nothing is armed, no flake is recorded, and nothing is rerun again");
});

test("A11-371: a rerun that has not concluded half an hour on goes to the run, and one the host cannot read waits until then", async () => {
  const { ctx: context, host, clock, read, first } = await afterFirstRemoval();
  clock.at += 29 * MINUTE;
  const unknownRun = await answerQueue(context, entryWith(first.heads), [{ url: URL, read }]);
  assert.equal(unknownRun.feedback, null, "the run is unknown to the host: it waits");
  assert.deepEqual(asked(host, "readCiRun"), [`readCiRun ${RUN_KEY}`]);
  host.ciRuns.runs.set(RUN_KEY, rerunOf("in_progress", null));
  clock.at += 2 * MINUTE;
  const late = await answerQueue(context, entryWith(first.heads), [{ url: URL, read }]);
  assert.match(late.feedback ?? "", /^The board reran the failed jobs and they did not pass\.$/m, "it is the run's now");
  assert.equal(late.heads[URL]?.step, "round");
});

test("A11-371: a pull request put in the queue by hand while its rerun runs is not rerun or armed again, and its record goes on counting the head", async () => {
  const { ctx: context, host, first } = await afterFirstRemoval();
  const queued = await answerQueue(context, entryWith(first.heads), [{ url: URL, read: feedback({ queued: true, removals: [removal(0)] }) }]);
  assert.deepEqual(queued.heads[URL], { head: HEAD, step: "rearmed", removals: 1, jobs: ["middleware"], retried: true });
  const again = await answerQueue(context, entryWith(queued.heads), [{ url: URL, read: removedRead(removal(0), removal(1)) }]);
  assert.match(again.feedback ?? "", /^The board reran the failed jobs once before; the queue removed the pull request again\.$/m, "removed again, it is the run's, and the brief claims no pass nobody judged");
  assert.doesNotMatch(again.feedback ?? "", /they passed/);
  assert.deepEqual([host.checksAndClaims.reruns.length, host.stackMerges.requests], [1, []]);
});

test("A11-371: the jobs are not rerun, and the round starts as before, when no rerun could be judged or the pull request would not be armed after it", async () => {
  const read = () => removedRead(removal(0));
  const blind = world({ logs: { [MIDDLEWARE]: UI_TEST } });
  const blindAnswer = await answerQueue(blind.ctx, entryWith(), [{ url: URL, read: read() }]);
  assert.match(blindAnswer.feedback ?? "", /^middleware failed at step /m, "a code host that cannot read a run's conclusion");
  assert.deepEqual(blind.host.checksAndClaims.reruns, []);
  for (const [what, over] of [["not approved at its head", { approvedAtHead: false }], ["conflicting with its base", { conflicting: true }]] as const) await assertNotRerun(what, over);
  const refused = flaky();
  refused.host.checksAndClaims.rerunRefusal = "Resource not accessible by integration (HTTP 403)";
  const answer = await answerQueue(refused.ctx, entryWith(), [{ url: URL, read: read() }]);
  assert.deepEqual([answer.heads[URL]?.step, answer.heads[URL]?.retried], ["round", undefined], "a rerun the host refuses starts the round, with the rerun still to make");
  const held = flaky({ runs: [failure(), failure(), failure()] });
  const third = await answerQueue(held.ctx, entryWith(), [{ url: URL, read: removedRead(removal(0), removal(1), removal(2)) }]);
  assert.deepEqual([third.heads[URL]?.step, held.host.checksAndClaims.reruns], ["held", []], "a pull request removed three times is held, and nothing is rerun for it");
});

test("A11-371: a failure the infrastructure caused is armed again with no rerun, as before", async () => {
  const { ctx: context, host } = world({ readsRuns: true, logs: { [MIDDLEWARE]: RUNNER_LOST }, runs: [lost()] });
  const answer = await answerQueue(context, entryWith(), [{ url: URL, read: removedRead(removal(0)) }]);
  assert.deepEqual([answer.heads[URL]?.step, host.checksAndClaims.reruns, host.stackMerges.requests], ["rearmed", [], [ARMED]]);
});

test("A11-371: on the board, an approved pull request the queue removed for a flaky test is retrying on its card, then back in the queue, and a second removal reaches the run", async () => {
  const run = finishedRun({
    outcome: readyPr,
    over: {},
    seed: (host) => {
      seedQueue([removal(0)])(host);
      host.checksAndClaims.logs.set(MIDDLEWARE, UI_TEST);
    },
    readsRuns: true,
  });
  await watching(run.pool);
  noRound(run);
  assert.equal(queueNote(run.entry() as never), RETRYING, "never shown as approved and idle");
  assert.deepEqual(run.host.checksAndClaims.reruns, [[MIDDLEWARE, GATE]]);
  run.host.ciRuns.runs.set(RUN_KEY, rerunOf("completed", "success"));
  await watching(run.pool);
  assert.deepEqual(run.host.stackMerges.requests, [ARMED], "back in the queue once");
  assert.equal(queueNote(run.entry() as never), "removed from the merge queue: middleware passed on rerun; the arm bot was asked to arm it again (1 of 2)");
  noRound(run);
  seedQueue([removal(0), removal(1)])(run.host);
  await watching(run.pool);
  assert.equal(run.entry().rounds, 1, "the second removal is a round of the run");
  assert.match(run.entry().feedback ?? "", FAILING_TEST_LINE);
  assert.deepEqual([run.host.checksAndClaims.reruns.length, run.host.stackMerges.requests.length], [1, 1]);
});

test("A11-371: a removal for another reason while the rerun runs does not give a later failed removal a second rerun", async () => {
  const { ctx: context, host, first } = await afterFirstRemoval();
  const timeout = removal(1, { reason: "timeout", groupCommit: null });
  const named = await answerQueue(context, entryWith(first.heads), [{ url: URL, read: removedRead(removal(0), timeout) }]);
  assert.deepEqual([named.heads[URL]?.step, named.heads[URL]?.retried], ["named", true]);
  const failedAgain = await answerQueue(context, entryWith(named.heads), [{ url: URL, read: removedRead(removal(0), timeout, removal(2)) }]);
  assert.match(failedAgain.feedback ?? "", /^middleware failed at step /m, "the run's");
  assert.equal(host.checksAndClaims.reruns.length, 1, "the head was rerun once");
});

test("A11-371: the re-arms already spent for a head are counted when the rerun passes", async () => {
  const { ctx: context, host, clock } = flaky({ runs: [lost(), failure(), failure()] });
  host.checksAndClaims.logs.set(MIDDLEWARE, ETARGET);
  const one = await answerQueue(context, entryWith(), [{ url: URL, read: removedRead(removal(0)) }]);
  assert.equal(one.heads[URL]?.rearms, 1);
  host.checksAndClaims.logs.set(MIDDLEWARE, UI_TEST);
  const two = await answerQueue(context, entryWith(one.heads), [{ url: URL, read: removedRead(removal(0), removal(1)) }]);
  assert.deepEqual([two.heads[URL]?.step, two.heads[URL]?.rearms, two.heads[URL]?.retried], ["retrying", 1, true]);
  host.ciRuns.runs.set(RUN_KEY, rerunOf("completed", "success"));
  clock.at += MINUTE;
  const passed = await answerQueue(context, entryWith(two.heads), [{ url: URL, read: removedRead(removal(0), removal(1)) }]);
  assert.match(passed.heads[URL]?.note ?? "", /\(2 of 2\)$/);
});

test("A11-371: a job address that names no job is not rerun, since the code host leaves it out", async () => {
  const { ctx: context, host } = flaky({ runs: [failure([{ name: "middleware", step: STEP, detailsUrl: RUN_URL }])] });
  const answer = await answerQueue(context, entryWith(), [{ url: URL, read: removedRead(removal(0)) }]);
  assert.deepEqual([answer.heads[URL]?.step, host.checksAndClaims.reruns], ["round", []]);
});

async function assertNotRerun(what: string, over: Partial<PullFeedback>): Promise<void> {
  const { ctx: context, host } = flaky();
  const read = feedback(removedFrom(removal(0)), over);
  const answer = await answerQueue(context, entryWith(), [{ url: URL, read }]);
  assert.match(answer.feedback ?? "", /^middleware failed at step /m, what);
  assert.deepEqual(host.checksAndClaims.reruns, [], what);
}

test("HEY-364: an ejection the board reruns is info, and a rerun that did not pass is an error", async () => {
  const { ctx: context, host, clock } = flaky();
  const read = removedRead(removal(0));
  let first: Awaited<ReturnType<typeof answerQueue>> | undefined;
  const retrying = await boardLogOf(async () => { first = await answerQueue(context, entryWith(), [{ url: URL, read }]); });
  assert.match(retrying.join(""), /ejected from the merge queue: middleware, retrying \(.*\): the failed jobs of its merge group were rerun before a worker is asked level=info$/m);
  host.ciRuns.runs.set(RUN_KEY, rerunOf("completed", "failure"));
  clock.at += 10 * MINUTE;
  const failed = await boardLogOf(() => answerQueue(context, entryWith(first!.heads), [{ url: URL, read }]));
  assert.match(failed.join(""), /ejected from the merge queue: middleware: the rerun did not pass \(.*\) level=error$/m);
});

test("HEY-435: a round for a job with no failed test says what the job ended on, and calls nothing a failing test", async () => {
  const run = world({ readsRuns: true, logs: { [MIDDLEWARE]: TEARDOWN_JOB_LOG, [GATE]: stamped(["a job reported 'failure', not success"]) } });
  run.host.ciRuns.runs.set(RUN_KEY, rerunOf("completed", "success"));
  const first = await answerQueue(run.ctx, entryWith(), [{ url: URL, read: removedRead(removal(0)) }]);
  run.clock.at += MINUTE;
  const passed = await answerQueue(run.ctx, entryWith(first.heads), [{ url: URL, read: removedRead(removal(0)) }]);
  const second = await answerQueue(run.ctx, entryWith(passed.heads), [{ url: URL, read: removedRead(removal(0), removal(1)) }]);
  assert.match(second.feedback ?? "", /^What middleware ended on: Error during global teardown: .* started 66 programs/m);
  assert.doesNotMatch(second.feedback ?? "", /The failing test in|class-match|✓/, "nor is a passed test quoted among the error lines");
});
