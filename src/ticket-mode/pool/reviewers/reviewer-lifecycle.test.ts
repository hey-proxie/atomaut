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
import { test } from "node:test";

import { createCodeHost as createGithubCodeHost } from "../../../../plugins/github/code-host/code-host.ts";
import { fakePluginDependencies } from "../../../plugins/fakes/dependencies.ts";
import { corePolicy } from "../../../plugins/handed-to-plugins/policy.ts";
import { isSettledGreenOf, unrequiredRedOf } from "../../reviewer-gate/verdict-orders.ts";
import type { ReviewerPort, ReviewerRef } from "../../reviewer-port/reviewer-port.ts";
import { loadReviewerGate, readReviewerMemory, REVIEWER_LOGIN, reviewerMemoryPath, writeReviewerMemory } from "../../reviewer-port/reviewer-port.ts";
import { readyRun, startedFor } from "../fixtures/pull-and-reviewer-fixture.test.support.ts";
import { feedbackPull, ghFor } from "../fixtures/pull-and-reviewer-fixture/described-pulls.test.support.ts";
import { roundStarted, watchRound } from "../fixtures/pull-and-reviewer-fixture/feedback-rounds.test.support.ts";
import { fakeReviewer, REVIEWING } from "../fixtures/pull-and-reviewer-fixture/reviewer-port-fakes.test.support.ts";
import { at, captureStderr, endedOn, setup } from "../fixtures/run-setup-fixture.test.support.ts";
import type { World } from "../fixtures/run-setup-fixture.types.ts";
import { approvedPr, SWEPT_OTHER_PR, SWEPT_REPO, sweptPr } from "../fixtures/run-setup-fixture/pull-urls.test.support.ts";
import { reviewOn } from "../fixtures/tracker-and-writer-fixture/review-records.test.support.ts";
import { reviewerWith } from "../fixtures/tracker-and-writer-fixture/reviewer-ports.test.support.ts";
import type { CheckRunTiming, ReviewStatePull } from "./reviewer-lifecycle.types.ts";

test("a reviewer is closed once its verdict on its head is posted, and is not started again for that head", async () => {
  const { port, starts, closes } = reviewerWith();
  const pulls = { 1: feedbackPull() };
  const context = await readyRun(ghFor(pulls), { tickets: REVIEWING, reviewerPort: port });
  await context.pool.watchFeedback();
  await roundStarted();
  assert.deepEqual(starts.map((ref) => ref.head), ["h1"], "the reviewer for h1 is started");
  assert.deepEqual(closes, [], "and not closed before its verdict is posted");
  pulls[1] = feedbackPull({ reviews: [reviewOn(REVIEWER_LOGIN, "APPROVED", "h1")] });
  await context.restart().watchFeedback();
  await roundStarted();
  assert.deepEqual(closes, [{ pr: approvedPr.url, head: "h1" }], "closed once its approval is posted");
  await context.restart().watchFeedback();
  await roundStarted();
  assert.equal(closes.length, 1, "a closed reviewer is not closed again");
  assert.deepEqual(starts.map((ref) => ref.head), ["h1"], "and not started again for h1");
});

test("a reviewer still working at its verdict is asked again on each watch until it is closed", async () => {
  const { port, starts, closes } = reviewerWith({ closeAnswers: ["busy", "busy", "closed"] });
  const pulls = { 1: feedbackPull() };
  const context = await startedFor(port, pulls);
  pulls[1] = feedbackPull({ reviews: [reviewOn(REVIEWER_LOGIN, "APPROVED", "h1")] });
  const closesAfterEachWatch: number[] = [];
  for (let watch = 0; watch < 4; watch += 1) {
    await watchRound(context.pool);
    closesAfterEachWatch.push(closes.length);
  }
  assert.deepEqual(closesAfterEachWatch, [1, 2, 3, 3], "asked again on each watch while it is busy, and not once it is closed");
  assert.deepEqual(starts.map((ref) => ref.head), ["h1"], "nothing is started while it is busy");
});

test("a not-convinced verdict closes its reviewer in the watch that starts the round, and the sweep asks again while it is busy", async () => {
  const { port, closes } = reviewerWith({ closeAnswers: ["busy", "closed"] });
  const pulls = { 1: feedbackPull() };
  const context = await startedFor(port, pulls);
  pulls[1] = feedbackPull({ reviews: [reviewOn(REVIEWER_LOGIN, "CHANGES_REQUESTED", "h1")] });
  await watchRound(context.pool);
  assert.deepEqual([context.entry("NBF-1").phase, context.entry("NBF-1").rounds], ["running", 1], "the worker's round is started");
  assert.equal(closes.length, 1, "the close is asked in the watch that started the round, and found it busy");
  await context.pool.releaseReviewers();
  assert.equal(closes.length, 2, "the sweep asks again, and it is closed");
  await context.pool.releaseReviewers();
  assert.equal(closes.length, 2, "no further close once it is closed");
});

/**
 * A pool with no run at all, its reviewer on, and `pulls` open on nbl-ui-netbox: what reviews them is the sweep (A11-119).
 * @param port the reviewer port the sweep starts its reviewers through
 * @param pulls the pull requests described by number, open on nbl-ui-netbox
 */
async function sweptPool(port: ReviewerPort, pulls: Record<number, unknown>) {
  await loadReviewerGate();
  const made = setup({ max: 1, keys: [], tickets: REVIEWING, gh: ghFor(pulls), reviewerPort: port });
  return made;
}

test("A11-119: an open pull request no run lists gets one reviewer, and the sweep starts none for that head twice", async () => {
  const { port, starts } = fakeReviewer();
  const context = await sweptPool(port, { 1: feedbackPull() });
  await context.pool.reviewNewHeads();
  assert.deepEqual(starts, [{ pr: sweptPr, head: "h1" }], "one reviewer, for its head");
  await context.pool.reviewNewHeads();
  assert.equal(starts.length, 1, "a second sweep starts nothing for h1");
});

test("A11-119: a new head after requested changes gets a reviewer, though its run ended needs-human; the board says so beside the pull request", async () => {
  const { port, starts } = reviewerWith();
  await loadReviewerGate();
  const pulls = { 1: feedbackPull({ head: "h1", reviews: [reviewOn(REVIEWER_LOGIN, "CHANGES_REQUESTED", "h1")] }) };
  const context = await endedOn({ kind: "needs-human", reason: "which colour?" }, { max: 1, keys: ["NBF-1"], tickets: REVIEWING, options: { gh: ghFor(pulls), reviewerPort: port, clones: { "nbl-ui-netbox": "/repos/nbl-ui-netbox" } } });
  await context.pool.reviewNewHeads();
  assert.deepEqual(starts.map((ref) => ref.head), [], "h1 has its verdict, so nothing is started for it");
  assert.equal(context.pool.pullReviews()[sweptPr], "changes requested at h1");
  pulls[1] = feedbackPull({ head: "h2", reviews: [reviewOn(REVIEWER_LOGIN, "CHANGES_REQUESTED", "h1")] });
  await context.pool.reviewNewHeads();
  assert.deepEqual(starts.map((ref) => ref.head), ["h2"], "the new head is started");
  assert.equal(context.pool.pullReviews()[sweptPr], "reviewing", "and the board shows the reviewer on it");
});

/**
 * A code host whose review state is read by the GitHub plugin itself, off a scripted `gh pr view` of one pull request, so the judgement of "checks settled green" is the plugin's and the gate's, and not the world's.
 * Everything else is the world's.
 * @param world the fake GitHub world whose other reads are kept
 * @param pull the pull request as `gh pr view` reports it, scripted for the plugin to read
 */
function withPluginReviewState(world: World, pull: Record<string, unknown>): World {
  const policy = corePolicy(() => ({ fields: "headRefOid,reviews,author,statusCheckRollup", trustOf: () => "inside", settledOf: isSettledGreenOf, unrequiredRedOf }));
  const { headRefOid, author, statusCheckRollup, reviews } = pull as ReviewStatePull;
  const node = { number: 1, state: "OPEN", headRefOid, author, isCrossRepository: false, reviews: { nodes: reviews }, baseRef: null,
    commits: { nodes: [{ commit: { statusCheckRollup: { contexts: { pageInfo: { hasNextPage: false }, nodes: statusCheckRollup.map((check) => ({ __typename: "CheckRun", ...check })) } } } }] } };
  const listed = JSON.stringify({ data: { repository: { isPrivate: false, bot: null, pullRequests: { pageInfo: { hasNextPage: false, endCursor: null }, nodes: [node] } } } });
  const exec = () => ({ status: 0, stdout: listed, stderr: "" });
  const plugin = createGithubCodeHost(fakePluginDependencies({ policy, exec, execAsync: () => Promise.resolve(exec()) }));
  return { ...world, codeHost: { ...world.codeHost, readReviewState: (url) => plugin.readReviewState(url) } };
}

test("A11-340: a head pushed after changes were requested gets its reviewer once its checks settle green, with a cancelled duplicate run of a check beside the passing one", async () => {
  const { port, starts } = reviewerWith();
  await loadReviewerGate();
  const run = (name: string, conclusion: string, given: CheckRunTiming) => {
    const { runId, finished } = given;
    return ({ name, status: "COMPLETED", conclusion, startedAt: at(finished - 50), completedAt: at(finished), detailsUrl: `https://github.com/${SWEPT_REPO}/actions/runs/${runId}/job/1` });
  };
  const rollup = ["gate", "python", "middleware"].flatMap((name) => [run(name, "SUCCESS", { runId: 200, finished: 100 }), run(name, "CANCELLED", { runId: 201, finished: 120 })]);
  const blocked = { headRefOid: "h2", author: { login: "worker" }, statusCheckRollup: rollup, reviews: [{ author: { login: REVIEWER_LOGIN }, state: "CHANGES_REQUESTED", commit: { oid: "h1" }, submittedAt: at(200) }] };
  const pulls = { 1: feedbackPull({ head: "h2", reviews: [reviewOn(REVIEWER_LOGIN, "CHANGES_REQUESTED", "h1")], reviewDecision: "changes-requested" }) };
  const world = withPluginReviewState(ghFor(pulls), blocked);
  const context = await endedOn({ kind: "needs-human", reason: "which colour?" }, { max: 1, keys: ["NBF-1"], tickets: REVIEWING, options: { gh: world, reviewerPort: port, clones: { "nbl-ui-netbox": "/repos/nbl-ui-netbox" } } });
  await context.pool.reviewNewHeads();
  assert.deepEqual(starts.map((ref) => ref.head), ["h2"], "the new head, whose only review is on the head before, is started");
});

test("A11-119: a head with a posted review, or one ticket:review started, is not started by the sweep; the board says the verdict", async () => {
  const { port, starts } = fakeReviewer();
  const pulls = { 1: feedbackPull({ reviews: [reviewOn(REVIEWER_LOGIN, "APPROVED", "h1")] }) };
  const context = await sweptPool(port, pulls);
  await context.pool.reviewNewHeads();
  assert.deepEqual(starts, [], "a head with an approval is not started");
  assert.equal(context.pool.pullReviews()[sweptPr], "approved at h1");
  pulls[1] = feedbackPull({ head: "h2" });
  writeReviewerMemory(reviewerMemoryPath(context.settings.stateDir), { heads: new Map(), started: new Set([`${sweptPr}@h2`]), resumed: new Set(), reposts: new Map(), rereviewed: new Set(), seen: new Map(), unclaimed: new Map(), looks: new Map(), refusals: new Map(), carried: new Map(), starts: [] });
  await context.pool.reviewNewHeads();
  assert.deepEqual(starts, [], "a head ticket:review started is not started again");
});

test("A11-119: a start ticket:review recorded is kept by the pool's next write, and a pull request the pool forgot is not brought back by the file", async () => {
  const { port, starts } = fakeReviewer();
  const pulls: Record<number, unknown> = { 1: feedbackPull() };
  const context = await sweptPool(port, pulls);
  await context.pool.reviewNewHeads();
  const path = reviewerMemoryPath(context.settings.stateDir);
  const handStarted = `${SWEPT_OTHER_PR}@h9`;
  const recorded = readReviewerMemory(path).memory;
  recorded.started.add(handStarted);
  writeReviewerMemory(path, recorded);
  pulls[1] = feedbackPull({ state: "MERGED" });
  await context.pool.releaseReviewers();
  const onDisk = readReviewerMemory(path).memory.started;
  assert.ok(onDisk.has(handStarted), "the start ticket:review recorded survives the pool's write");
  assert.equal(onDisk.has(`${sweptPr}@h1`), false, "the forgotten start is not brought back");
  pulls[2] = feedbackPull({ head: "h9" });
  await context.pool.reviewNewHeads();
  assert.deepEqual(starts.map((ref) => ref.pr), [sweptPr], "pull request 2 at h9 is not started again");
});

test("A11-119: a refusal to start is said once for a head, and is asked again on the next sweep; a head not settled green starts nothing", async () => {
  const starts: ReviewerRef[] = [];
  const port: ReviewerPort = { ...fakeReviewer().port, async start(ref) { starts.push(ref); return { refusal: "no reviewer for it: its author is outside the org" }; } };
  const context = await sweptPool(port, { 1: feedbackPull() });
  const logged = await captureStderr(async () => {
    await context.pool.reviewNewHeads();
    await context.pool.reviewNewHeads();
  });
  assert.equal(starts.length, 2, "each sweep asks again, since a refusal is not recorded as started");
  assert.equal(logged.filter((line) => line.includes("its author is outside the org")).length, 1, "and said once");
  assert.equal(context.pool.pullReviews()[sweptPr], "not reviewed: no reviewer for it: its author is outside the org");
  const unsettled = await sweptPool(fakeReviewer().port, { 1: feedbackPull({ checks: [{ name: "ci", status: "IN_PROGRESS" }] }) });
  await unsettled.pool.reviewNewHeads();
  assert.equal(unsettled.pool.pullReviews()[sweptPr], "waiting for checks at h1", "and it is not started");
});

test("A11-172: a start the claim refused is shown on each pull request's line and once as the board's warning, and is asked again; a start without a claim says so", async () => {
  const forbidden = "gh: Resource not accessible by integration (HTTP 403)";
  const starts: ReviewerRef[] = [];
  let answer: Awaited<ReturnType<ReviewerPort["start"]>> = { refusal: `no reviewer: its claim could not be made (${forbidden}), so none is started`, unclaimed: forbidden };
  const running = new Set<string>();
  const port: ReviewerPort = { ...fakeReviewer().port, live: async (ref) => running.has(`${ref.pr}@${ref.head}`),
    async start(ref) { starts.push(ref); if (!("refusal" in answer)) running.add(`${ref.pr}@${ref.head}`); return answer; } };
  const context = await sweptPool(port, { 1: feedbackPull(), 2: feedbackPull() });
  const logged = await captureStderr(async () => {
    await context.pool.reviewNewHeads();
    await context.pool.reviewNewHeads();
  });
  assert.equal(starts.length, 4, "both pull requests are asked again on the second sweep: a refused claim is not recorded as started");
  assert.deepEqual(Object.values(context.pool.pullReviews()), [`cannot claim for review: ${forbidden}`, `cannot claim for review: ${forbidden}`]);
  assert.equal(context.pool.claimWarning(), `Reviews cannot be claimed on GitHub: ${forbidden} (2 pull requests). Run atomaut doctor.`, "one line for both");
  assert.equal(logged.filter((line) => line.includes(`reviews cannot be claimed on GitHub: ${forbidden}`)).length, 1, "and one log line for the cause");
  answer = { label: "fake-reviewer", unclaimed: forbidden };
  await context.pool.reviewNewHeads();
  assert.deepEqual(Object.values(context.pool.pullReviews()), [`reviewing without a claim: ${forbidden}`, `reviewing without a claim: ${forbidden}`]);
  assert.equal(context.pool.claimWarning(), `Reviews start without a claim on GitHub: ${forbidden} (2 pull requests); no other instance is seen. Run atomaut doctor.`);
});
