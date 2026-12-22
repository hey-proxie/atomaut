/**
 * Split out of `src/ticket-mode/pool-merge-queue.test.ts` (part 2) so each test file stays within 500 lines (max-lines burndown).
 * Hooks and setup from the original file are repeated here so this part keeps its isolation.
 */
// @ts-check

import { test } from "node:test";
import assert from "node:assert/strict";
import { createFakeCodeHost, queueFailureKey } from "../plugins/fakes/code-host.ts";
import type { PullFeedback } from "../plugins/contracts/code-host.ts";
import { queueNote } from "./board-view/run-reason.ts";
import { REVIEWER_LOGIN } from "./reviewer-port.ts";
import { answerQueue } from "./pool-merge-queue.ts";

import {
  ARMED, ETARGET, FAILING_TEST_LINE, GATE, GROUPS, HEAD, MIDDLEWARE, MINUTE, RETRYING,
  RUNNER_LOST, RUN_KEY, RUN_URL, STEP, UI_TEST, URL, afterFirstRemoval, asked, entryWith,
  failure, feedback, finishedRun, flaky, lost, noRound, readyPr, removal, removedFrom, rerunOf,
  seedQueue, watchedWithLog, watching, world,
} from "./pool-merge-queue.test.support.ts";

test("A11-371: a second removal at the same head goes to the run, quoting the failing test, and reruns nothing", async () => {
  const { ctx, host, clock } = flaky();
  host.ciRuns.runs.set(RUN_KEY, rerunOf("completed", "success"));
  const first = await answerQueue(ctx, entryWith(), [{ url: URL, read: feedback(removedFrom(removal(0))) }]);
  clock.at += MINUTE;
  const passed = await answerQueue(ctx, entryWith(first.heads), [{ url: URL, read: feedback(removedFrom(removal(0))) }]);
  const second = await answerQueue(ctx, entryWith(passed.heads), [{ url: URL, read: feedback(removedFrom(removal(0), removal(1))) }]);
  assert.match(second.feedback ?? "", /^The board reran the failed jobs once and they passed, so it asked the arm bot to queue the pull request again; the queue removed it again\.$/m);
  assert.match(second.feedback ?? "", FAILING_TEST_LINE, "the failing test is quoted");
  assert.deepEqual(second.heads[URL], { head: HEAD, step: "round", removals: 2, jobs: ["middleware"], roundStarted: true, retried: true, rearms: 1, note: "ejected from the merge queue: middleware, sent to the run" });
  assert.deepEqual([host.checksAndClaims.reruns.length, host.stackMerges.requests.length], [1, 1], "one rerun and one arm for the head, however often it is removed");
});

test("A11-371: a rerun that fails again goes to the run, quoting the failing test, once the failure it reran has had time to be replaced", async () => {
  const { ctx, host, clock, recorded, read, first } = await afterFirstRemoval();
  host.ciRuns.runs.set(RUN_KEY, rerunOf("completed", "failure"));
  clock.at += MINUTE;
  const stale = await answerQueue(ctx, entryWith(first.heads), [{ url: URL, read }]);
  assert.deepEqual([stale.heads, stale.feedback], [first.heads, null], "a failure read a minute after the rerun may be the one that was rerun");
  clock.at += 5 * MINUTE;
  const again = await answerQueue(ctx, entryWith(first.heads), [{ url: URL, read }]);
  assert.match(again.feedback ?? "", /^The board reran the failed jobs and they did not pass\.$/m);
  assert.match(again.feedback ?? "", FAILING_TEST_LINE);
  assert.deepEqual(again.heads[URL], { head: HEAD, step: "round", removals: 1, jobs: ["middleware"], roundStarted: true, retried: true, note: "ejected from the merge queue: middleware, sent to the run" });
  assert.deepEqual([host.stackMerges.requests, recorded, host.checksAndClaims.reruns.length], [[], [], 1], "nothing is armed, no flake is recorded, and nothing is rerun again");
});

test("A11-371: a rerun that has not concluded half an hour on goes to the run, and one the host cannot read waits until then", async () => {
  const { ctx, host, clock, read, first } = await afterFirstRemoval();
  clock.at += 29 * MINUTE;
  assert.equal((await answerQueue(ctx, entryWith(first.heads), [{ url: URL, read }])).feedback, null, "the run is unknown to the host: it waits");
  assert.deepEqual(asked(host, "readCiRun"), [`readCiRun ${RUN_KEY}`]);
  host.ciRuns.runs.set(RUN_KEY, rerunOf("in_progress", null));
  clock.at += 2 * MINUTE;
  const late = await answerQueue(ctx, entryWith(first.heads), [{ url: URL, read }]);
  assert.match(late.feedback ?? "", /^The board reran the failed jobs and they did not pass\.$/m, "it is the run's now");
  assert.equal(late.heads[URL]?.step, "round");
});

test("A11-371: a pull request put in the queue by hand while its rerun runs is not rerun or armed again, and its record goes on counting the head", async () => {
  const { ctx, host, first } = await afterFirstRemoval();
  const queued = await answerQueue(ctx, entryWith(first.heads), [{ url: URL, read: feedback({ queued: true, removals: [removal(0)] }) }]);
  assert.deepEqual(queued.heads[URL], { head: HEAD, step: "rearmed", removals: 1, jobs: ["middleware"], retried: true });
  const again = await answerQueue(ctx, entryWith(queued.heads), [{ url: URL, read: feedback(removedFrom(removal(0), removal(1))) }]);
  assert.match(again.feedback ?? "", /^The board reran the failed jobs once before; the queue removed the pull request again\.$/m, "removed again, it is the run's, and the brief claims no pass nobody judged");
  assert.doesNotMatch(again.feedback ?? "", /they passed/);
  assert.deepEqual([host.checksAndClaims.reruns.length, host.stackMerges.requests], [1, []]);
});

test("A11-371: the jobs are not rerun, and the round starts as before, when no rerun could be judged or the pull request would not be armed after it", async () => {
  const read = (over: Partial<PullFeedback> = {}) => feedback(removedFrom(removal(0)), over);
  const blind = world({ logs: { [MIDDLEWARE]: UI_TEST } });
  assert.match((await answerQueue(blind.ctx, entryWith(), [{ url: URL, read: read() }])).feedback ?? "", /^middleware failed at step /m, "a code host that cannot read a run's conclusion");
  assert.deepEqual(blind.host.checksAndClaims.reruns, []);
  for (const [what, over] of [["not approved at its head", { approvedAtHead: false }], ["conflicting with its base", { conflicting: true }]] as const) {
    const { ctx, host } = flaky();
    assert.match((await answerQueue(ctx, entryWith(), [{ url: URL, read: read(over) }])).feedback ?? "", /^middleware failed at step /m, what);
    assert.deepEqual(host.checksAndClaims.reruns, [], what);
  }
  const refused = flaky();
  refused.host.checksAndClaims.rerunRefusal = "Resource not accessible by integration (HTTP 403)";
  const answer = await answerQueue(refused.ctx, entryWith(), [{ url: URL, read: read() }]);
  assert.deepEqual([answer.heads[URL]?.step, answer.heads[URL]?.retried], ["round", undefined], "a rerun the host refuses starts the round, with the rerun still to make");
  const held = flaky({ runs: [failure(), failure(), failure()] });
  const third = await answerQueue(held.ctx, entryWith(), [{ url: URL, read: feedback(removedFrom(removal(0), removal(1), removal(2))) }]);
  assert.deepEqual([third.heads[URL]?.step, held.host.checksAndClaims.reruns], ["held", []], "a pull request removed three times is held, and nothing is rerun for it");
});

test("A11-371: a failure the infrastructure caused is armed again with no rerun, as before", async () => {
  const { ctx, host } = world({ readsRuns: true, logs: { [MIDDLEWARE]: RUNNER_LOST }, runs: [lost()] });
  const answer = await answerQueue(ctx, entryWith(), [{ url: URL, read: feedback(removedFrom(removal(0))) }]);
  assert.deepEqual([answer.heads[URL]?.step, host.checksAndClaims.reruns, host.stackMerges.requests], ["rearmed", [], [ARMED]]);
});

test("A11-371: on the board, an approved pull request the queue removed for a flaky test is retrying on its card, then back in the queue, and a second removal reaches the run", async () => {
  const run = finishedRun(readyPr, {}, (host) => { seedQueue([removal(0)])(host); host.checksAndClaims.logs.set(MIDDLEWARE, UI_TEST); }, { readsRuns: true });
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
  const { ctx, host, first } = await afterFirstRemoval();
  const timeout = removal(1, { reason: "timeout", groupCommit: null });
  const named = await answerQueue(ctx, entryWith(first.heads), [{ url: URL, read: feedback(removedFrom(removal(0), timeout)) }]);
  assert.deepEqual([named.heads[URL]?.step, named.heads[URL]?.retried], ["named", true]);
  const failedAgain = await answerQueue(ctx, entryWith(named.heads), [{ url: URL, read: feedback(removedFrom(removal(0), timeout, removal(2))) }]);
  assert.match(failedAgain.feedback ?? "", /^middleware failed at step /m, "the run's");
  assert.equal(host.checksAndClaims.reruns.length, 1, "the head was rerun once");
});

test("A11-371: the re-arms already spent for a head are counted when the rerun passes", async () => {
  const { ctx, host, clock } = flaky({ runs: [lost(), failure(), failure()] });
  host.checksAndClaims.logs.set(MIDDLEWARE, ETARGET);
  const one = await answerQueue(ctx, entryWith(), [{ url: URL, read: feedback(removedFrom(removal(0))) }]);
  assert.equal(one.heads[URL]?.rearms, 1);
  host.checksAndClaims.logs.set(MIDDLEWARE, UI_TEST);
  const two = await answerQueue(ctx, entryWith(one.heads), [{ url: URL, read: feedback(removedFrom(removal(0), removal(1))) }]);
  assert.deepEqual([two.heads[URL]?.step, two.heads[URL]?.rearms, two.heads[URL]?.retried], ["retrying", 1, true]);
  host.ciRuns.runs.set(RUN_KEY, rerunOf("completed", "success"));
  clock.at += MINUTE;
  const passed = await answerQueue(ctx, entryWith(two.heads), [{ url: URL, read: feedback(removedFrom(removal(0), removal(1))) }]);
  assert.match(passed.heads[URL]?.note ?? "", /\(2 of 2\)$/);
});

test("A11-371: a job address that names no job is not rerun, since the code host leaves it out", async () => {
  const { ctx, host } = flaky({ runs: [failure([{ name: "middleware", step: STEP, detailsUrl: RUN_URL }])] });
  const answer = await answerQueue(ctx, entryWith(), [{ url: URL, read: feedback(removedFrom(removal(0))) }]);
  assert.deepEqual([answer.heads[URL]?.step, host.checksAndClaims.reruns], ["round", []]);
});

test("A11-397: a pull request that only the reviewer approved at its head, removed from the queue for a cause the change did not make, is put back in the queue", async () => {
  // No `feedback.approvedAtHead` override: the read leaves the reviewer's approval out of `approvedAtHead` (A11-179), and the merge queue still counts it through `verdictAtHead`.
  const reviewerOnly = (host: ReturnType<typeof createFakeCodeHost>) => {
    seedQueue([removal(0)])(host);
    Object.assign(host.pullAt(URL)!, { feedback: {}, reviews: [{ author: REVIEWER_LOGIN, state: "APPROVED", commit: HEAD, at: 1 }] });
    host.checksAndClaims.logs.set(MIDDLEWARE, ETARGET);
    host.queues.failures.set(queueFailureKey(URL, GROUPS[0]), lost());
  };
  const run = finishedRun(readyPr, {}, reviewerOnly, { tickets: { reviewer: "atomic" } });
  const read = await run.host.readPullFeedback(URL, "worker-bot", [REVIEWER_LOGIN]);
  assert.deepEqual([read?.approvedAtHead, read?.verdictAtHead, read?.authors], [false, "approved", []], "the read leaves the reviewer's approval out of approvedAtHead and its reviews out of the feedback, and says its verdict");
  const log = await watchedWithLog(run);
  assert.deepEqual(run.host.stackMerges.requests, [ARMED], "the arm bot is asked once");
  assert.doesNotMatch(log, /it is not approved at this head/);
  assert.equal(run.entry().queueHeads?.[URL]?.step, "rearmed");
  assert.equal(run.entry().queueHeads?.[URL]?.rearms, 1);
  noRound(run);
});

test("A11-397: a pull request the queue removed is armed again on the reviewer's verdict only while GitHub's decision does not ask for changes", async () => {
  const read = (over: Partial<PullFeedback>) => feedback(removedFrom(removal(0)), { approvedAtHead: false, verdictAtHead: "approved", reviewDecision: "approved", ...over });
  const lostRun = { logs: { [MIDDLEWARE]: ETARGET }, runs: [lost()] };
  const approved = world(lostRun);
  const answer = await answerQueue(approved.ctx, entryWith(), [{ url: URL, read: read({}) }]);
  assert.deepEqual([answer.heads[URL]?.step, answer.heads[URL]?.rearms, approved.host.stackMerges.requests], ["rearmed", 1, [ARMED]], "the reviewer's verdict approves it");
  const changes = world(lostRun);
  const refused = await answerQueue(changes.ctx, entryWith(), [{ url: URL, read: read({ reviewDecision: "changes-requested" }) }]);
  assert.deepEqual([refused.heads[URL]?.step, changes.host.stackMerges.requests], ["named", []], "GitHub asks for changes, whatever the verdict says");
  assert.match(refused.heads[URL]?.note ?? "", /not armed again: it is not approved at this head$/);
  const none = world(lostRun);
  assert.deepEqual([(await answerQueue(none.ctx, entryWith(), [{ url: URL, read: read({ verdictAtHead: null }) }])).heads[URL]?.step, none.host.stackMerges.requests], ["named", []], "no verdict at the head, and no approval by anyone else");
  const older = world(lostRun);
  const person = await answerQueue(older.ctx, entryWith(), [{ url: URL, read: read({ approvedAtHead: true, verdictAtHead: undefined }) }]);
  assert.deepEqual([person.heads[URL]?.step, older.host.stackMerges.requests], ["rearmed", [ARMED]], "a host that says no verdict still has a person's approval counted");
  const vetoed = world(lostRun);
  const vetoedAnswer = await answerQueue(vetoed.ctx, entryWith(), [{ url: URL, read: read({ approvedAtHead: true, verdictAtHead: "changes-requested" }) }]);
  assert.deepEqual([vetoedAnswer.heads[URL]?.step, vetoed.host.stackMerges.requests], ["named", []], "a person's approval is not armed over the reviewer's newer request for changes, even when GitHub's decision says nothing");
});
