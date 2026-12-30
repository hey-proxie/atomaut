/**
 * The host's own programs are named in protected-paths.json, where the hook refuses a worker's write to them.
 * The transcript of a session is found by its session id, not by the project folder it is filed under.
 * A worker mid-turn can wait on a prompt while its pane quotes the trust dialog for its own folder, which a restarted pool could misread.
 * Herdr has a service, and a machine without one spawns the server directly, so the session's server is started with no systemd-run.
 * The stop hook judges an outcome file stale by its time, so a file written before the run parked is refused at a stop.
 * A test holding a blockers read must not wait with `settled()`, since that waits for this very read.
 * The runs a tick starts are listed working, so the extra passes it takes to start them do not read them as gone.
 * The tracker read is what re-reads a waiting run's blockers, so a branch's push is seen on the next read, as on the server's cadence.
 * A pane that cannot be read leaves the idle clock to decide alone: with a shell shown on it the run would be waiting.
 * The stop hook records the question a Grill turn ended with, beside the outcome file the agent did not write.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { isPublishable } from "../../board-view/pull-status-and-notes/publish-offers.ts";
import { runStatus } from "../../board-view/pull-status-and-notes/status-and-holds.ts";
import { checkNote, reasonOf } from "../../board-view/run-reason.ts";
import { flakesPath, flakesView, readFlakes, recordFlakes } from "../../pull-reading/flakes.ts";
import type { Flake } from "../../pull-reading/flakes.types.ts";
import { eachCaseAsync } from "../fixtures/each-case.test.support.ts";
import { needsHumanRun, parkedOnQuestion } from "../fixtures/plan-and-ci-fixture.test.support.ts";
import { jobPage, redCheck, RUNNER_LOST, SECOND_HEAD, stamped, TEST_FAILED, withCi } from "../fixtures/plan-and-ci-fixture/failed-checks.test.support.ts";
import { draftRun, readyRun } from "../fixtures/pull-and-reviewer-fixture.test.support.ts";
import { feedbackPull, ghFor } from "../fixtures/pull-and-reviewer-fixture/described-pulls.test.support.ts";
import { briefWithoutAdvice, finishRound, rerunThenRound, watchRound } from "../fixtures/pull-and-reviewer-fixture/feedback-rounds.test.support.ts";
import { at, captureStderr } from "../fixtures/run-setup-fixture.test.support.ts";
import type { World } from "../fixtures/run-setup-fixture.types.ts";
import { approvedPr } from "../fixtures/run-setup-fixture/pull-urls.test.support.ts";
import { approvalAt, FIRST_HEAD, replyAt } from "../fixtures/tracker-and-writer-fixture/review-records.test.support.ts";
import type { RunMaker } from "./red-check-rounds.types.ts";

const BAD_GATEWAY = stamped(["Run gh api repos/x/y", "gh: HTTP 502: Server Error", "##[error]Process completed with exit code 1."]);
const NETWORK_DOWN = stamped(["Run npm ci", "npm error code ECONNRESET", "npm error network aborted", "##[error]Process completed with exit code 1."]);

/** A run made by `make` over a gh that serves one pull request at `head` with `checks` failing and the logs of `logs` by job id; `pulls` is changed to change what it serves later. */
async function redRun(checks: unknown[], logs: Record<number, string>, make: RunMaker = readyRun) {
  const pulls: Record<number, unknown> = { 1: feedbackPull({ head: FIRST_HEAD, checks }) };
  const ci = withCi(ghFor(pulls), logs);
  return { pulls, ci, ctx: await make(ci) };
}

test("A11-154: a red check at the current head starts one fix round for a run Ready to merge, one that ended needs-human and one parked, naming the check and its log lines", async () => {
  const kinds = {
    "Ready to merge": (gh: World) => readyRun(gh),
    "needs-human": needsHumanRun,
    "parked on a question": (gh: World) => parkedOnQuestion(gh),
  };
  await eachCaseAsync((Object.entries(kinds)), async ([kind, make]) => {
    const pulls: Record<number, unknown> = { 1: feedbackPull({ head: FIRST_HEAD, checks: [redCheck("test", 11)] }) };
    const ci = withCi(ghFor(pulls), { 11: TEST_FAILED });
    const context = await make(ci);
    await rerunThenRound(context.pool);
    assert.deepEqual([context.entry("NBF-1").phase, context.entry("NBF-1").rounds, context.entry("NBF-1").review], ["running", 1, [approvedPr]], `${kind}: one round`);
    assert.equal(briefWithoutAdvice(context.entry("NBF-1").feedback), [`test failed on the head commit of ${approvedPr.url}:`, "  not ok 3 - git spawn classification", "  AssertionError: expected 1 to equal 2"].join("\n"),
      `${kind}: the check and its error lines, without the runner's noise, its timestamps or its exit-code line`);
    assert.deepEqual(context.entry("NBF-1").checkHeads, { [approvedPr.url]: { head: FIRST_HEAD, step: "round", answeredTo: 400, reruns: 1 } }, `${kind}: the head is answered`);
    assert.match(readFileSync(join(context.dir, "brief.md"), "utf8"), /^> {3}AssertionError: expected 1 to equal 2$/m, `${kind}: the brief quotes the log lines`);
    assert.deepEqual([ci.logReads, ci.reruns], [[11, 11], [[jobPage(11)]]], `${kind}: the job is rerun once, and the log is read for the rerun and for the brief`);
  });
});

/** The flakes the log at `path` holds; a log that cannot be read fails the test. */
function flakesHeld(path: string): readonly Flake[] {
  const read = readFlakes(path);
  if ("unreadable" in read) throw new Error(read.unreadable);
  return read.flakes;
}

test("A11-300: a job that is green on rerun starts no round and is written to flakes.json in the board's state; three in seven days list the test as needing a fix", async () => {
  const { pulls, ci, ctx } = await redRun([redCheck("test", 11)], { 11: stamped(["FAIL  src/a.test.ts > flakes sometimes", "AssertionError: expected 1 to equal 2"]) });
  await watchRound(ctx.pool);
  assert.deepEqual([ctx.entry("NBF-1").phase, ctx.entry("NBF-1").rounds, ci.reruns], ["finished", undefined, [[jobPage(11)]]], "reran once, no round");
  assert.equal(ctx.entry("NBF-1").checkHeads?.[approvedPr.url]?.rerun?.for, "code");
  pulls[1] = feedbackPull({ head: FIRST_HEAD, checks: [{ ...redCheck("test", 11), conclusion: null, status: "IN_PROGRESS", isRequired: true }] });
  await watchRound(ctx.pool);
  assert.deepEqual(flakesHeld(flakesPath(ctx.settings.stateDir)), [], "while the rerun is under way nothing is recorded");
  pulls[1] = feedbackPull({ head: FIRST_HEAD, checks: [{ ...redCheck("test", 11), conclusion: "SUCCESS", isRequired: true }] });
  await watchRound(ctx.pool);
  assert.deepEqual([ctx.entry("NBF-1").phase, ctx.entry("NBF-1").rounds], ["finished", undefined], "green on rerun: no round");
  assert.deepEqual(flakesHeld(flakesPath(ctx.settings.stateDir)).map(({ test, check, run, head, pull }) => ({ test, check, run, head, pull })),
    [{ test: "src/a.test.ts > flakes sometimes", check: "test", run: jobPage(11), head: FIRST_HEAD, pull: approvedPr.url }], "the test that failed, the run and the head");
  await watchRound(ctx.pool);
  assert.equal(flakesHeld(flakesPath(ctx.settings.stateDir)).length, 1, "recorded once");
  const more = [60, 70].map((at) => ({ test: "src/a.test.ts > flakes sometimes", check: "test", run: jobPage(100 + at), head: SECOND_HEAD, pull: approvedPr.url, at }));
  recordFlakes(flakesPath(ctx.settings.stateDir), more, 100);
  const heldFlakes = flakesHeld(flakesPath(ctx.settings.stateDir));
  assert.deepEqual(flakesView(heldFlakes, 1000).tests.map(({ test, count }) => [test, count]), [["src/a.test.ts > flakes sometimes", 3]], "the third flake in seven days lists the test");
});

test("A11-300: a round that ends with no push and a worker's reply that says the failure is unrelated ends in one more rerun, and red again after it a person decides", async () => {
  const { pulls, ci, ctx } = await redRun([redCheck("test", 11)], { 11: TEST_FAILED });
  await rerunThenRound(ctx.pool);
  assert.deepEqual([ctx.entry("NBF-1").rounds, ci.reruns.length], [1, 1], "the rerun was red again: one round");
  await finishRound(ctx);
  pulls[1] = feedbackPull({ head: FIRST_HEAD, checks: [redCheck("test", 11)], comments: [{ ...replyAt("worker-bot", 30), body: "No change: this failure is unrelated to my pull request, it is the runner's." }] });
  await watchRound(ctx.pool);
  assert.deepEqual([ctx.entry("NBF-1").phase, ctx.entry("NBF-1").rounds, ci.reruns.length], ["finished", 1, 2], "no second round, and the failed jobs are rerun once more");
  assert.equal(ctx.entry("NBF-1").checkHeads?.[approvedPr.url]?.rerun?.for, "reply");
  pulls[1] = feedbackPull({ head: FIRST_HEAD, checks: [redCheck("test", 11, 900)], comments: [{ ...replyAt("worker-bot", 30), body: "No change: this failure is unrelated to my pull request, it is the runner's." }] });
  await watchRound(ctx.pool);
  assert.deepEqual([ctx.entry("NBF-1").phase, ctx.entry("NBF-1").rounds, ci.reruns.length, ctx.entry("NBF-1").checkHeads?.[approvedPr.url]?.step], ["finished", 1, 2, "named"], "red again: a person decides, and nothing more is rerun");
});

test("A11-154: a required roll-up that failed is replaced in the round by the jobs behind it and their log lines", async () => {
  const roll = { ...redCheck("gate", 40), isRequired: true };
  const { ctx } = await redRun([roll, redCheck("suite", 41), redCheck("lint", 42)], { 40: stamped(["##[error]Process completed with exit code 1.", "a job reported 'failure', not success"]), 41: TEST_FAILED, 42: BAD_GATEWAY });
  await rerunThenRound(ctx.pool);
  assert.equal(briefWithoutAdvice(ctx.entry("NBF-1").feedback), [`suite failed on the head commit of ${approvedPr.url}:`, "  not ok 3 - git spawn classification", "  AssertionError: expected 1 to equal 2",
    `lint also failed on the head commit of ${approvedPr.url} for an infrastructure reason (GitHub answered with a server error): that is not a fault in your change, so leave it; the next push runs it again.`].join("\n"),
    "the gate names no cause: the jobs behind it are named, each by what its own log says");
  const infra = await redRun([roll, redCheck("suite", 41)], { 40: stamped(["a job reported 'failure', not success"]), 41: RUNNER_LOST });
  await watchRound(infra.ctx.pool);
  assert.deepEqual([infra.ctx.entry("NBF-1").phase, infra.ci.reruns], ["finished", [[jobPage(41)]]], "a roll-up over a lost runner is a rerun of the job, not a round");
  assert.deepEqual(infra.ci.logReads, [41], "and the roll-up's own log, which names no cause, is not read");
});

test("A11-154: a head that stays red after its round starts no second round, a restart starts none, and a new red head starts one more", async () => {
  const { pulls, ci, ctx } = await redRun([redCheck("test", 11)], { 11: TEST_FAILED, 12: TEST_FAILED });
  await rerunThenRound(ctx.pool);
  assert.equal(ctx.entry("NBF-1").rounds, 1);
  await finishRound(ctx);
  await watchRound(ctx.pool);
  await watchRound(ctx.restart());
  assert.deepEqual([ctx.entry("NBF-1").phase, ctx.entry("NBF-1").rounds], ["finished", 1], "the worker pushed nothing and the head is red still: it was answered");
  assert.deepEqual(ci.logReads, [11, 11], "and its log is not read again");
  pulls[1] = feedbackPull({ head: SECOND_HEAD, checks: [redCheck("test", 12)] });
  await rerunThenRound(ctx.pool);
  assert.deepEqual([ctx.entry("NBF-1").phase, ctx.entry("NBF-1").rounds], ["running", 2], "the worker pushed a head that is red: it is rerun, and red again one more round");
  assert.deepEqual(ctx.entry("NBF-1").checkHeads, { [approvedPr.url]: { head: SECOND_HEAD, step: "round", answeredTo: 400, reruns: 1 } }, "the record follows the head");
  await finishRound(ctx);
  pulls[1] = feedbackPull({ head: SECOND_HEAD });
  await watchRound(ctx.pool);
  assert.equal(ctx.entry("NBF-1").rounds, 2, "green: nothing more");
});

test("A11-154: red checks wake no run the board does not resume: a draft awaiting Approve, a run that concluded, a run a person stopped, and one whose pull request merged", async () => {
  const red = () => ghFor({ 1: feedbackPull({ head: FIRST_HEAD, checks: [redCheck("test", 11)] }) });
  const draft = withCi(red(), { 11: TEST_FAILED });
  const drafted = await draftRun(draft);
  await watchRound(drafted.pool);
  assert.deepEqual([drafted.entry("NBF-1").phase, drafted.entry("NBF-1").rounds, drafted.entry("NBF-1").checkHeads], ["finished", undefined, undefined], "a draft waits for Approve");
  assert.deepEqual(draft.logReads, [], "and its log is not read");
  await eachCaseAsync(([["concluded", { kind: "checked" as const, reason: "nothing to do" }], ["stopped", { kind: "stopped" as const }]] as const), async ([why, outcome]) => {
    const ci = withCi(red(), { 11: TEST_FAILED });
    const context = await needsHumanRun(ci);
    context.store.set({ ...context.store.get(), entries: context.store.get().entries.map((entry) => ({ ...entry, outcome })) });
    await watchRound(context.pool);
    assert.deepEqual([context.entry("NBF-1").phase, context.entry("NBF-1").rounds], ["finished", undefined], why);
    assert.deepEqual(ci.logReads, [], `${why}: its log is not read`);
  });
  const mergedPulls: Record<number, unknown> = { 1: feedbackPull({ head: FIRST_HEAD, checks: [redCheck("test", 11)] }) };
  const merged = withCi(ghFor(mergedPulls), { 11: TEST_FAILED });
  const done = await needsHumanRun(merged);
  mergedPulls[1] = feedbackPull({ state: "MERGED", head: FIRST_HEAD, checks: [redCheck("test", 11)] });
  await watchRound(done.pool);
  assert.deepEqual([done.entry("NBF-1").rounds, merged.logReads], [undefined, []], "a merged pull request has no checks to answer");
});

test("A11-154: a check whose log cannot be read is named as such, and a head with several failing checks names each with a share of the log lines", async () => {
  const pulls: Record<number, unknown> = { 1: feedbackPull({ head: FIRST_HEAD, checks: [redCheck("lint", 21), redCheck("typecheck", 22)] }) };
  const ci = withCi(ghFor(pulls), { 22: TEST_FAILED });
  const context = await readyRun(ci);
  await captureStderr(async () => { await rerunThenRound(context.pool); });
  assert.equal(briefWithoutAdvice(context.entry("NBF-1").feedback), [`lint failed on the head commit of ${approvedPr.url}; its log could not be read.`,
    `typecheck failed on the head commit of ${approvedPr.url}:`, "  not ok 3 - git spawn classification", "  AssertionError: expected 1 to equal 2"].join("\n"));
  const long = stamped(Array.from({ length: 100 }, (_, i) => `Error: failure number ${i}`));
  const many: Record<number, unknown> = { 1: feedbackPull({ head: SECOND_HEAD, checks: [redCheck("a", 31), redCheck("b", 32)] }) };
  const heavy = await readyRun(withCi(ghFor(many), { 31: long, 32: long }));
  await rerunThenRound(heavy.pool);
  const quoted = briefWithoutAdvice(heavy.entry("NBF-1").feedback).split("\n").filter((line) => line.startsWith("  "));
  assert.equal(quoted.length, 40, "forty lines in all, the last of each log");
  assert.equal(quoted.at(-1), "  Error: failure number 99");
});

test("A11-154: at the round cap a red check hands a run the board does not watch to a person, who reads Needs you and answers with Respond; a watched one goes to the cap round's deciding agent (A11-495)", async () => {
  const watchedPulls: Record<number, unknown> = { 1: feedbackPull({ head: FIRST_HEAD, checks: [redCheck("test", 11)] }) };
  const watchedCi = withCi(ghFor(watchedPulls), { 11: TEST_FAILED });
  const watched = await readyRun(watchedCi);
  watched.store.set({ ...watched.store.get(), entries: watched.store.get().entries.map((entry) => ({ ...entry, rounds: 3 })) });
  await rerunThenRound(watched.pool);
  assert.deepEqual([watched.entry("NBF-1").rounds, watched.entry("NBF-1").handedBack, watched.entry("NBF-1").capRound?.latest.startsWith("test failed on the head commit")], [3, undefined, true]);
  assert.notEqual(runStatus(watched.entry("NBF-1")), "needs-you");
  await eachCaseAsync(([needsHumanRun, (gh: World) => parkedOnQuestion(gh)]), async (make) => {
    const pulls: Record<number, unknown> = { 1: feedbackPull({ head: FIRST_HEAD, checks: [redCheck("test", 11)] }) };
    const ci = withCi(ghFor(pulls), { 11: TEST_FAILED });
    const context = await make(ci);
    context.store.set({ ...context.store.get(), entries: context.store.get().entries.map((entry) => ({ ...entry, rounds: 3 })) });
    context.fakeHerdr.calls.length = 0;
    await rerunThenRound(context.pool);
    const run = context.entry("NBF-1");
    assert.deepEqual([run.phase, run.rounds], ["finished", 3], "no round is started");
    assert.match(run.handedBack ?? "", /The pull requests keep getting feedback: the board answered 3 rounds on its own and stopped\. Respond to review starts another\. The latest: test failed on the head commit/);
    assert.equal(runStatus(run), "needs-you");
    assert.deepEqual(context.fakeHerdr.calls.filter((arguments_) => arguments_.includes("close") || arguments_.includes("start")), [], "nothing is closed or started");
    const handed = run.handedBack;
    await watchRound(context.pool);
    assert.equal(context.entry("NBF-1").handedBack, handed, "the head was answered with the hand-back: it is not said again");
    await context.pool.respond("NBF-1");
    assert.deepEqual([context.entry("NBF-1").phase, context.entry("NBF-1").asked, context.entry("NBF-1").handedBack, context.entry("NBF-1").rounds], ["queued", true, undefined, undefined], "Respond starts the count again");
  });
});

test("A11-154: a check that failed for an infrastructure reason is rerun once for its head and named on the card, and no worker is handed it", async () => {
  await eachCaseAsync(([[RUNNER_LOST, "a runner was lost or a rate limit was hit"], [BAD_GATEWAY, "GitHub answered with a server error"], [NETWORK_DOWN, "a network error"]] as const), async ([log, reason]) => {
    const { ci, ctx } = await redRun([redCheck("test", 11)], { 11: log }, needsHumanRun);
    await watchRound(ctx.pool);
    assert.deepEqual([ctx.entry("NBF-1").phase, ctx.entry("NBF-1").rounds, ctx.entry("NBF-1").feedback], ["finished", undefined, undefined], `${reason}: no round`);
    assert.deepEqual(ci.reruns, [[jobPage(11)]], `${reason}: the failed jobs of its workflow run are rerun, asked for by the page of the check`);
    const note = `Reran test on 1a2b3c4d: ${reason}`;
    assert.deepEqual(ctx.entry("NBF-1").checkHeads, { [approvedPr.url]: { head: FIRST_HEAD, step: "rerun", note, reruns: 1 } }, `${reason}: recorded for the head`);
    assert.equal(checkNote(ctx.entry("NBF-1")), note, `${reason}: said on the run's card`);
    await watchRound(ctx.pool);
    assert.equal(ci.reruns.length, 1, `${reason}: asked again, it is not rerun twice`);
  });
});

test("A11-154: an infrastructure check red again on the same head after its rerun is named for a person, and no round or second rerun follows", async () => {
  const { pulls, ci, ctx } = await redRun([redCheck("test", 11)], { 11: RUNNER_LOST });
  await watchRound(ctx.pool);
  assert.equal(ci.reruns.length, 1);
  pulls[1] = feedbackPull({ head: FIRST_HEAD, checks: [{ ...redCheck("test", 11), conclusion: null, status: "IN_PROGRESS" }] });
  await watchRound(ctx.pool);
  assert.deepEqual([ctx.entry("NBF-1").checkHeads?.[approvedPr.url]?.step, ci.logReads], ["rerun", [11]], "while the rerun is under way there is nothing red, and nothing is read");
  pulls[1] = feedbackPull({ head: FIRST_HEAD, checks: [redCheck("test", 11, 500)] });
  const logged = await captureStderr(async () => { await watchRound(ctx.pool); });
  const note = "test failed again on 1a2b3c4d after a rerun (a runner was lost or a rate limit was hit): a person decides";
  assert.deepEqual(ctx.entry("NBF-1").checkHeads, { [approvedPr.url]: { head: FIRST_HEAD, step: "named", note, answeredTo: 500, reruns: 1 } });
  assert.deepEqual([ctx.entry("NBF-1").phase, ctx.entry("NBF-1").rounds, ci.reruns.length], ["finished", undefined, 1], "no worker is handed it, and it is not rerun again");
  assert.equal(checkNote(ctx.entry("NBF-1")), note);
  assert.ok(logged.some((line) => line.includes(`NBF-1: ${note}`)), "said in the log");
  await watchRound(ctx.pool);
  assert.deepEqual([ci.reruns.length, ci.logReads.length], [1, 2], "and said once");
});

test("A11-154: a head with a check the code failed and a check the infrastructure failed starts a round for the first, which names the second, and reruns nothing", async () => {
  const { ci, ctx } = await redRun([redCheck("test", 11), redCheck("install", 12)], { 11: TEST_FAILED, 12: NETWORK_DOWN });
  await rerunThenRound(ctx.pool);
  assert.equal(ctx.entry("NBF-1").rounds, 1);
  assert.equal(briefWithoutAdvice(ctx.entry("NBF-1").feedback), [`test failed on the head commit of ${approvedPr.url}:`, "  not ok 3 - git spawn classification", "  AssertionError: expected 1 to equal 2",
    `install also failed on the head commit of ${approvedPr.url} for an infrastructure reason (a network error): that is not a fault in your change, so leave it; the next push runs it again.`].join("\n"));
  assert.deepEqual(ci.reruns, [[jobPage(11), jobPage(12)]], "both are rerun once, before the round, as the one run's failed jobs; the round does not rerun them again, and the push that fixes the first runs the second again");
});

test("A11-154: a code host whose read of a log throws leaves the check unread, named as such, and the round still starts", async () => {
  const { ci, ctx } = await redRun([redCheck("test", 11)], { 11: TEST_FAILED });
  ci.codeHost.readCheckLog = () => { throw new Error("the code host fell over\nat somewhere"); };
  const logged = await captureStderr(async () => { await rerunThenRound(ctx.pool); });
  assert.equal(briefWithoutAdvice(ctx.entry("NBF-1").feedback), `test failed on the head commit of ${approvedPr.url}; its log could not be read.`);
  assert.ok(logged.some((line) => line.includes(`the log of test on ${jobPage(11)} could not be read: the code host fell over`)), logged.join("\n"));
});

test("A11-154: a rerun GitHub refuses names the check for a person and is not asked again, and a parked run's workspace is not touched by a rerun", async () => {
  const pulls: Record<number, unknown> = { 1: feedbackPull({ head: FIRST_HEAD, checks: [redCheck("test", 11)] }) };
  const ci = withCi(ghFor(pulls), { 11: RUNNER_LOST }, "gh: Resource not accessible by integration (HTTP 403)");
  const context = await parkedOnQuestion(ci);
  context.fakeHerdr.calls.length = 0;
  const logged = await captureStderr(async () => { await watchRound(context.pool); });
  const note = "test failed on 1a2b3c4d for an infrastructure reason (a runner was lost or a rate limit was hit) and could not be rerun (gh: Resource not accessible by integration (HTTP 403)): a person decides";
  assert.ok(logged.some((line) => line.includes(`NBF-1: ${note}`)), logged.join("\n"));
  assert.deepEqual(context.entry("NBF-1").checkHeads, { [approvedPr.url]: { head: FIRST_HEAD, step: "named", note, answeredTo: 400 } }, "named, so no watch reads its log and is refused again");
  assert.deepEqual([context.entry("NBF-1").workspace, context.entry("NBF-1").phase, context.entry("NBF-1").rounds], ["w2", "finished", undefined], "the run stays parked, and no round is started");
  await watchRound(context.pool);
  assert.deepEqual(ci.logReads, [11], "and the next watch asks nothing");
  assert.deepEqual(context.fakeHerdr.calls.filter((arguments_) => arguments_.includes("close")), []);
});

test("A11-154: a name for a person is dropped once nothing fails on the head any more, and the head stays answered", async () => {
  const pulls: Record<number, unknown> = { 1: feedbackPull({ head: FIRST_HEAD, checks: [redCheck("test", 11)] }) };
  const ci = withCi(ghFor(pulls), { 11: RUNNER_LOST }, "gh: HTTP 403");
  const context = await readyRun(ci);
  await captureStderr(async () => { await watchRound(context.pool); });
  assert.match(checkNote(context.entry("NBF-1")) ?? "", /a person decides$/);
  pulls[1] = feedbackPull({ head: FIRST_HEAD });
  await watchRound(context.pool);
  assert.deepEqual([checkNote(context.entry("NBF-1")), context.entry("NBF-1").checkHeads?.[approvedPr.url]], [null, { head: FIRST_HEAD, step: "named", answeredTo: 400 }]);
});

/** NBF-1's pull request as GitHub gives it at `FIRST_HEAD`: a required `gate` that is `conclusion`, and whatever else `over` adds. */
const gated = (conclusion: string | null, over: Parameters<typeof feedbackPull>[0] = {}) =>
  feedbackPull({ head: FIRST_HEAD, checks: [{ name: "gate", __typename: "CheckRun", conclusion, completedAt: conclusion === null ? null : at(400), isRequired: true }], ...over });

test("A11-179: a run that ended reviewed reads Awaiting review until a watch reads its pull request approved at its head with every required check green, and says what it waits on", async () => {
  const pulls: Record<number, unknown> = { 1: gated("SUCCESS") };
  const context = await readyRun(ghFor(pulls));
  const status = () => [runStatus(context.entry("NBF-1")), reasonOf(context.entry("NBF-1")).line, context.entry("NBF-1").outcome?.kind];
  assert.deepEqual(status(), ["awaiting-review", "not read yet", "reviewed"], "the round ended, and no watch has read the pull request");
  await context.pool.watchFeedback();
  assert.deepEqual(status(), ["awaiting-review", "review: none yet at 1a2b3c4d", "reviewed"], "green checks and no review at all: A11-177's pull request");
  assert.deepEqual(context.entry("NBF-1").pullHeads, { [approvedPr.url]: { head: FIRST_HEAD, approved: false, review: "none", red: [], pending: [] } });
  pulls[1] = gated("SUCCESS", { reviews: [approvalAt(FIRST_HEAD)], reviewDecision: "review-required" });
  await context.pool.watchFeedback();
  assert.deepEqual(status(), ["awaiting-review", "review: none yet at 1a2b3c4d", "reviewed"], "an approval does not outrank GitHub's own review decision");
  pulls[1] = gated(null, { reviews: [approvalAt(FIRST_HEAD)], reviewDecision: "approved" });
  await context.pool.watchFeedback();
  assert.deepEqual(status(), ["awaiting-review", "checks not passed: gate", "reviewed"], "a required check that has not concluded is not green");
  assert.equal(context.entry("NBF-1").rounds, undefined, "and no round was started for any of it");
  pulls[1] = gated("SUCCESS", { reviews: [approvalAt(FIRST_HEAD)], reviewDecision: "approved" });
  await context.pool.watchFeedback();
  assert.deepEqual(status(), ["ready-to-merge", null, "reviewed"], "approved at the head by the required review, with the required checks green there");
  assert.equal(isPublishable(context.entry("NBF-1")), true);
  pulls[1] = gated("SUCCESS", { head: SECOND_HEAD, reviews: [approvalAt(FIRST_HEAD)], reviewDecision: "approved" });
  await context.pool.watchFeedback();
  assert.deepEqual(status(), ["awaiting-review", "review: none yet at 5e6f7a8b", "reviewed"], "a push takes the approval of the earlier head with it: a reviewed run is watched until it merges");
  assert.equal(isPublishable(context.entry("NBF-1")), false);
  pulls[1] = gated("SUCCESS", { head: SECOND_HEAD, reviews: [approvalAt(SECOND_HEAD), { ...approvalAt(SECOND_HEAD), state: "CHANGES_REQUESTED", submittedAt: at(9) }] });
  await context.pool.watchFeedback();
  assert.deepEqual(status(), ["awaiting-review", "changes requested at 5e6f7a8b", "reviewed"], "the newest verdict on the head decides");
});

test("A11-179: a pull request that merged is not read as 'not read yet' in the minutes before the tracker says so: the watch keeps its head record", async () => {
  const pulls: Record<number, unknown> = { 1: gated("SUCCESS", { reviews: [approvalAt(FIRST_HEAD)], reviewDecision: "approved" }) };
  const context = await readyRun(ghFor(pulls));
  await context.pool.watchFeedback();
  assert.equal(runStatus(context.entry("NBF-1")), "ready-to-merge");
  pulls[1] = gated("SUCCESS", { state: "MERGED", reviews: [approvalAt(FIRST_HEAD)], reviewDecision: "approved" });
  await context.pool.watchFeedback();
  assert.deepEqual([runStatus(context.entry("NBF-1")), reasonOf(context.entry("NBF-1")).line], ["ready-to-merge", null], "the tracker has not been asked yet; the run does not flicker to 'not read yet'");
});

test("A11-179: a check red on the default branch starts no fix round, is not rerun, and is named on the card as red on main with the ticket that owns it; once main is green without a passing report it is the run's again", async () => {
  const roll = { ...redCheck("gate", 40), isRequired: true };
  const owned = stamped(["refusal: refusalOwners is retired by NBF-127", "##[error]Process completed with exit code 1."]);
  const pulls: Record<number, unknown> = { 1: feedbackPull({ head: FIRST_HEAD, checks: [roll, redCheck("refusalOwners", 41)], reviews: [approvalAt(FIRST_HEAD)] }) };
  const ci = withCi(ghFor(pulls), { 40: stamped(["a job reported 'failure', not success"]), 41: owned });
  ci.host.seedDefaultBranch("x/nbl-ui-netbox", ["refusalOwners", "gate"]);
  const context = await readyRun(ci);
  await watchRound(context.pool);
  const run = context.entry("NBF-1");
  const note = "refusalOwners is red on main / not this run's; owned by NBF-127";
  assert.deepEqual([run.phase, run.rounds, run.feedback, ci.reruns], ["finished", undefined, undefined, []], "no round and no rerun");
  assert.deepEqual(run.checkHeads, { [approvedPr.url]: { head: FIRST_HEAD, step: "not-ours", note, notOurs: { refusalOwners: "NBF-127", gate: "NBF-127" }, waitingOnMain: ["refusalOwners", "gate"] } });
  assert.equal(checkNote(run), note, "the card names it, and the ticket that owns it");
  assert.deepEqual([runStatus(run), reasonOf(run).line], ["awaiting-review", "checks red: gate (not this run's)"], "and it is still red there, so the run is not Ready to merge");
  assert.deepEqual(ci.logReads, [41], "the log that names the owner is read once, for the check behind the gate");
  await watchRound(context.pool);
  assert.deepEqual([context.entry("NBF-1").rounds, ci.logReads], [undefined, [41]], "looked at again on the next watch, it is the same: nothing more is read or started");
  ci.host.seedDefaultBranch("x/nbl-ui-netbox", []);
  await rerunThenRound(context.pool);
  assert.deepEqual([context.entry("NBF-1").phase, context.entry("NBF-1").rounds, context.entry("NBF-1").checkHeads], ["running", 1, { [approvedPr.url]: { head: FIRST_HEAD, step: "round", answeredTo: 400, reruns: 1 } }], "main stops failing it but reports nothing passing (as a host of 1.14 does): the check is the run's, and gets its round (A11-215: with a passing report the pull request is updated from main instead)");
  assert.match(context.entry("NBF-1").feedback ?? "", /^refusalOwners failed on the head commit of /);
});
