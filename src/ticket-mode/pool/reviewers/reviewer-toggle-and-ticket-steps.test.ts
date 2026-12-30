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
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { compareCodeUnits } from "../../../lib/code-unit-order.ts";
import type { TicketSource } from "../../../plugins/contracts/tracker.types.ts";
import { createFakeCodeHost } from "../../../plugins/fakes/code-host.ts";
import { createFakePublisher } from "../../../plugins/fakes/publisher.ts";
import { createFakeReviewer } from "../../../plugins/fakes/reviewer.ts";
import { runStatus } from "../../board-view/pull-status-and-notes/status-and-holds.ts";
import { reasonOf } from "../../board-view/run-reason.ts";
import { createSettledPool } from "../../pool-settle/pool-settled-fixture.ts";
import { loadReviewerGate, reviewerMemoryPath, writeReviewerMemory } from "../../reviewer-port/reviewer-port.ts";
import { claimantOf } from "../../settings/instance-identity.ts";
import { parseTicketSettings } from "../../settings/settings-parse.ts";
import { eachCaseAsync } from "../fixtures/each-case.test.support.ts";
import { finishedOn, mergedWith, STEP_1_PR, STEP_2_PR, stepsTracker } from "../fixtures/plan-and-ci-fixture.test.support.ts";
import { programStandIns } from "../fixtures/program-stand-ins.test.support.ts";
import { readRatherReady, readyRun } from "../fixtures/pull-and-reviewer-fixture.test.support.ts";
import { feedbackPull, ghFor } from "../fixtures/pull-and-reviewer-fixture/described-pulls.test.support.ts";
import { REVIEWING } from "../fixtures/pull-and-reviewer-fixture/reviewer-port-fakes.test.support.ts";
import { settled, setup, withStderrCaptured } from "../fixtures/run-setup-fixture.test.support.ts";
import { source } from "../fixtures/run-setup-fixture/default-tracker.test.support.ts";
import { PLANNER } from "../fixtures/run-setup-fixture/planner-settings.test.support.ts";
import { approvedPr, SWEPT_OTHER_PR, SWEPT_REPO, sweptPr } from "../fixtures/run-setup-fixture/pull-urls.test.support.ts";
import { herdrName, ticketDirectory } from "../pool.ts";

const SWEPT_STARTED_PR = `https://github.com/${SWEPT_REPO}/pull/3`;

const PLUGIN_REVIEWER_OFF = { providers: { reviewer: { provider: "atomic", enabled: false } }, drafts: false };

test("A11-161: with the reviewer switched off the sweep starts no reviewer and says so: each open pull request reads \"waiting on the reviewer (off)\", one no run lists included, and the state is off-required", async () => {
  const fake = createFakeReviewer();
  await loadReviewerGate();
  const world = ghFor({ 1: feedbackPull() });
  const made = setup({ max: 1, keys: [], tickets: PLUGIN_REVIEWER_OFF, gh: world, reviewerPort: fake });
  await made.pool.reviewNewHeads();
  assert.deepEqual(fake.started, [], "no reviewer starts");
  assert.deepEqual(made.pool.pullReviews(), { [sweptPr]: "waiting on the reviewer (off)" });
  assert.equal(made.pool.reviewerState(), "off-required");
  assert.equal(world.host.calls.some((call) => call.startsWith("readReviewState")), false, "the pull request's review is not read: nothing is reviewed");
});

test("A11-161: switched back on, the reviewer resumes on the next head: one reviewer for each open pull request's current head, once per head, and none for a head the memory holds", async () => {
  const fake = createFakeReviewer();
  const pulls: Record<number, unknown> = { 1: feedbackPull({ head: "h1" }), 2: feedbackPull({ head: "h2" }), 3: feedbackPull({ head: "h3" }) };
  await loadReviewerGate();
  const made = setup({ max: 1, keys: [], tickets: REVIEWING, gh: ghFor(pulls), reviewerPort: fake });
  writeReviewerMemory(reviewerMemoryPath(made.settings.stateDir), { heads: new Map(), started: new Set([`${SWEPT_STARTED_PR}@h3`]), resumed: new Set(), reposts: new Map(), rereviewed: new Set(), seen: new Map(), unclaimed: new Map(), looks: new Map(), refusals: new Map(), carried: new Map(), starts: [] });
  const restarted = made.restart();
  await restarted.reviewNewHeads();
  assert.deepEqual(fake.started.map(({ pr, head }) => `${pr}@${head}`).toSorted(compareCodeUnits), [`${sweptPr}@h1`, `${SWEPT_OTHER_PR}@h2`, `${SWEPT_STARTED_PR}@h3`].toSorted(compareCodeUnits),
    "one for each head: h3, which the memory says was started, has no reviewer left and no verdict file, so it has its one fresh reviewer (A11-459, HEY-550)");
  await restarted.reviewNewHeads();
  await restarted.reviewNewHeads();
  assert.deepEqual(fake.started.map(({ pr, head }) => `${pr}@${head}`).toSorted(compareCodeUnits), [`${sweptPr}@h1`, `${SWEPT_OTHER_PR}@h2`, `${SWEPT_STARTED_PR}@h3`].toSorted(compareCodeUnits),
    "later sweeps start nothing more");
  await restarted.reviewNewHeads();
  assert.equal(fake.started.length, 3, "and only one per head");
  pulls[1] = feedbackPull({ head: "h1b" });
  await restarted.reviewNewHeads();
  assert.deepEqual(fake.started.slice(3).map(({ head }) => head), ["h1b"], "a new head is the next to start");
  assert.equal(restarted.reviewerState(), "on");
  assert.equal(made.settings.reviewerRequired, true, "a block that names a reviewer plugin is required");
});

test("A11-161: with reviews required and no reviewer (the block says none), the same line is shown; with the reviewer's block naming it and `required` false, people review there and nothing extra is said", async () => {
  const required = setup({ max: 1, keys: [], tickets: { providers: { reviewer: { provider: "none", required: true } }, drafts: false }, gh: ghFor({ 1: feedbackPull() }) });
  await loadReviewerGate();
  await required.pool.reviewNewHeads();
  assert.equal(required.pool.reviewerState(), "off-required");
  assert.deepEqual(required.pool.pullReviews(), { [sweptPr]: "waiting on the reviewer (off)" });
  const notRequired = setup({ max: 1, keys: [], tickets: { providers: { reviewer: { provider: "atomic", enabled: false, required: false } }, drafts: false }, gh: ghFor({ 1: feedbackPull() }) });
  await notRequired.pool.reviewNewHeads();
  assert.equal(notRequired.pool.reviewerState(), "none");
  assert.deepEqual(notRequired.pool.pullReviews(), {}, "no pull request no run lists is shown: nothing extra is shown anywhere");
});

test("A11-161: a reviewer that refuses to start on this host is off, and required says it: the pool starts none, and the state follows the requirement", async () => {
  await loadReviewerGate();
  await eachCaseAsync(([[{ ...REVIEWING }, "off-required"], [{ ...REVIEWING, providers: { reviewer: { provider: "atomic", required: false } } }, "none"]] as const), async ([tickets, state]) => {
    const fake = createFakeReviewer("the gate's modules do not load");
    await fake.load();
    const made = setup({ max: 1, keys: [], tickets: tickets, gh: ghFor({ 1: feedbackPull() }), reviewerPort: fake });
    const refusing = createSettledPool(made.store, { settings: made.settings, source, codeHost: createFakeCodeHost(), ...programStandIns(), hook: { node: "/node", bin: "/tool/src/bin.ts" }, herdr: made.fakeHerdr.run, reviewer: fake, hostFile: "/work/.agent-org/host.json", now: () => 100,
      load: () => ({ load: 1, cores: 14 }), transcriptsRoot: join(made.root, "transcripts"), wait: async () => {}, pluginRecord: join(made.root, "no-plugin-record.json") });
    await refusing.reviewNewHeads();
    assert.deepEqual(fake.started, [], "nothing starts");
    assert.equal(refusing.reviewerState(), state, JSON.stringify(tickets));
  });
});

test("A11-161: with no reviewer and no requirement, a run's open pull requests read \"awaiting your review\" from the queue, with no read of GitHub, and no Pull requests section is listed", async () => {
  const world = ghFor({ 1: feedbackPull() });
  const context = await readyRun(world, { tickets: { drafts: false } });
  assert.equal(context.pool.reviewerState(), "none");
  world.host.calls.length = 0;
  await context.pool.reviewNewHeads();
  assert.deepEqual(context.pool.pullReviews(), { [approvedPr.url]: "awaiting your review" }, "the run's own pull request, from the queue");
  assert.deepEqual(world.host.calls, [], "nothing is read from GitHub to say it, and no repository's open pull requests are listed");
});

test("A11-161: with reviews required and the reviewer off, a run's open pull requests read waiting on the reviewer (off) too, listed or not", async () => {
  const context = await readyRun(ghFor({ 1: feedbackPull() }), { tickets: PLUGIN_REVIEWER_OFF });
  assert.equal(context.pool.reviewerState(), "off-required");
  assert.equal(context.pool.pullReviews()[approvedPr.url], "waiting on the reviewer (off)", "the run's own pull request, before any sweep");
  await context.pool.reviewNewHeads();
  assert.deepEqual(context.pool.pullReviews(), { [approvedPr.url]: "waiting on the reviewer (off)", [sweptPr]: "waiting on the reviewer (off)" });
});

test("A11-161: a reviewer that was running when it was switched off is not stopped: its workspace stays, and the board that has it on again retires it once its pull request closes", async () => {
  const fake = createFakeReviewer();
  await loadReviewerGate();
  const made = setup({ max: 1, keys: [], tickets: REVIEWING, gh: ghFor({ 1: feedbackPull({ head: "h1" }) }), reviewerPort: fake });
  await made.pool.reviewNewHeads();
  assert.equal(fake.started.length, 1);
  const off = setup({ max: 1, keys: [], tickets: PLUGIN_REVIEWER_OFF, gh: ghFor({ 1: feedbackPull({ head: "h1", state: "MERGED" }) }), reviewerPort: fake });
  await off.pool.releaseReviewers();
  assert.deepEqual([fake.retired, fake.closed], [[], []], "a board with the reviewer off closes and retires nothing: it only stops new starts");
  const on = setup({ max: 1, keys: [], tickets: REVIEWING, gh: ghFor({ 1: feedbackPull({ head: "h1", state: "MERGED" }) }), reviewerPort: fake });
  await on.pool.releaseReviewers();
  assert.deepEqual(fake.retired, [sweptPr], "the reviewer, active again, retires it through listedPulls");
});

const PUBLISH_OFF = { providers: { publish: { provider: "slack", enabled: false, run: "post {prs} into {dir}", connectors: ["^mcp__chat__send"] } } };

test("A11-161: a run Ready to merge waits through the publisher being off, and enabling it starts and queues no publish run: nothing is published retroactively", async () => {
  const off = await readyRun(ghFor({}), { tickets: PUBLISH_OFF });
  off.store.set(readRatherReady(off.store.get()));
  assert.equal(off.settings.publish, null, "the publisher is off: the board has none");
  const enabled = parseTicketSettings({ clones: { "nbl-ui-netbox": "/repos/nbl-ui-netbox", "nbl-ui-platform-libs": "/repos/libs" }, stateDir: off.settings.stateDir,
    tickets: { providers: { publish: { provider: "slack", run: "post {prs} into {dir}", connectors: ["^mcp__chat__send"] } } } });
  assert.notEqual(enabled.publish, null);
  off.fakeHerdr.calls.length = 0;
  const board = createSettledPool(off.store, { settings: enabled, source, codeHost: createFakeCodeHost(), ...programStandIns(), hook: { node: "/node", bin: "/tool/src/bin.ts" }, herdr: off.fakeHerdr.run, hostFile: "/work/.agent-org/host.json", now: () => 400,
    load: () => ({ load: 1, cores: 14 }), transcriptsRoot: join(off.root, "transcripts"), wait: async () => {}, pluginRecord: join(off.root, "no-plugin-record.json"),
    publisher: createFakePublisher({ connectors: ["^mcp__chat__send"] }) });
  await board.tick();
  assert.equal(off.store.get().publish, undefined, "no publish run is queued by enabling the publisher");
  assert.equal(off.fakeHerdr.calls.some((arguments_) => arguments_.includes("start")), false, "and none is started");
  assert.equal(runStatus(off.entry("NBF-1")), "ready-to-merge", "the run is as it was: a person's Publish is what publishes");
});

/**
 * Step 1's pull request merges and the board queues step 2, whose run starts and ends on `outcome` with its own pull request merged: the pool as it is once step 2 is settled.
 * @param made the pool and its settings, from `finishedOn`
 * @param tracker the tracker the test links the pull requests in
 * @param outcome the fields of step 2's outcome, over its pull request
 */
async function throughStepTwo(made: Awaited<ReturnType<typeof finishedOn>>, tracker: ReturnType<typeof stepsTracker>["tracker"], outcome: Record<string, unknown>) {
  const { pool, status, settings } = made;
  tracker.linkPull("NBF-1", STEP_1_PR, "merged");
  await pool.refreshTracker();
  await pool.tick();
  status.set(herdrName("NBF-1"), "working");
  await pool.tick();
  const stepTwo = { kind: "ready-pr", prs: [{ repo: "nbl-ui-platform-libs", url: STEP_2_PR }], ...outcome };
  mergedWith(stepTwo, made.codeHost);
  writeFileSync(join(ticketDirectory(settings, "NBF-1"), "outcome.json"), JSON.stringify(stepTwo));
  status.set(herdrName("NBF-1"), "idle");
  await pool.tick();
  tracker.linkPull("NBF-1", STEP_2_PR, "merged");
  await pool.refreshTracker();
}

test("A11-168: a two-step ticket whose first pull request merges Partial starts its second step with no person", async () => {
  const { tracker, source: tracked } = stepsTracker();
  const { pool, entry, store, settings } = await finishedOn({ kind: "ready-pr", prs: [{ repo: "nbl-ui-platform-libs", url: STEP_1_PR }], partial: "step 1 of 2: the second half" }, tracked);
  assert.equal(entry("NBF-1").phase, "finished", "step 1's run ended on its pull request");
  tracker.linkPull("NBF-1", STEP_1_PR, "merged");
  await pool.refreshTracker();
  const queued = entry("NBF-1");
  assert.deepEqual([queued.phase, queued.steps, queued.session, queued.outcome, queued.partial, queued.pullStates], ["queued", [{ step: 1, of: 2, prs: [STEP_1_PR] }], undefined, undefined, undefined, undefined],
    "the finished run is replaced by a queued one that records the step and its pull request");
  assert.equal(reasonOf(queued).line, "step 1 of 2 merged; step 2 queued");
  assert.equal(runStatus(queued), "queued");
  await pool.tick();
  assert.equal(entry("NBF-1").phase, "running", "the next pass starts it with no person");
  const brief = readFileSync(join(ticketDirectory(settings, "NBF-1"), "brief.md"), "utf8");
  assert.match(brief, /## Steps already merged/);
  assert.ok(brief.includes(`- step 1 of 2: ${STEP_1_PR}`) && brief.includes("This run does step 2 of 2"), "its brief names the step it does and the one merged");
  assert.equal(reasonOf(entry("NBF-1")).line, "step 1 of 2 merged; step 2 running");
  assert.deepEqual(tracker.claimed, [{ key: "NBF-1", claimant: claimantOf(settings) }], "two runs of one ticket claimed it once");
  assert.equal(store.get().entries.length, 1, "one entry for the ticket throughout");
});

test("HEY-191: a first step that merges saying step 2 of 2 continues starts step 2 on the same ticket", async () => {
  const { tracker, source: tracked } = stepsTracker();
  const partial = "step 2 of 2 continues after this merges: the one-box smoke of the released revert";
  const { pool, entry, store, settings } = await finishedOn({ kind: "ready-pr", prs: [{ repo: "nbl-ui-platform-libs", url: STEP_1_PR }], partial }, tracked);
  tracker.linkPull("NBF-1", STEP_1_PR, "merged");
  await pool.refreshTracker();
  const queued = entry("NBF-1");
  assert.deepEqual([queued.phase, queued.steps], ["queued", [{ step: 1, of: 2, prs: [STEP_1_PR] }]]);
  assert.equal(reasonOf(queued).line, "step 1 of 2 merged; step 2 queued");
  await pool.tick();
  assert.equal(entry("NBF-1").phase, "running");
  const brief = readFileSync(join(ticketDirectory(settings, "NBF-1"), "brief.md"), "utf8");
  assert.ok(brief.includes("This run does step 2 of 2"));
  assert.equal(store.get().entries.length, 1, "one entry for the ticket throughout");
});

test("A11-168: step 2 of 2 merges with Closes and its run reads Completed; nothing is queued and the ticket is completed", async () => {
  const { tracker, source: tracked } = stepsTracker();
  const made = await finishedOn({ kind: "ready-pr", prs: [{ repo: "nbl-ui-platform-libs", url: STEP_1_PR }], partial: "step 1 of 2" }, tracked);
  await throughStepTwo(made, tracker, {});
  const last = made.entry("NBF-1");
  assert.deepEqual([last.phase, runStatus(last), last.steps?.map(({ step }) => step), last.partial], ["finished", "completed", [1], undefined], "the last step's run is finished and completed, with no step queued after it");
  assert.equal(tracker.ticketOf("NBF-1")?.status, "Done", "its pull request ends the ticket");
});

test("A11-168: a partial pull request that merges naming no step, the last step, or a step not past the last merged queues nothing and needs a person, with the reason", async () => {
  const reasons: [string, string][] = [
    ["the settings page", "Partial merged: the settings page. It names no step, so nothing was queued: queue it to start what remains"],
    ["step 2 of 2: the docs", "Partial merged: step 2 of 2: the docs. It names step 2 of 2, the last, with Partial: the last step closes the ticket"],
  ];
  await eachCaseAsync((reasons), async ([partial, reason]) => {
    const { tracker, source: tracked } = stepsTracker();
    const { pool, entry } = await finishedOn({ kind: "ready-pr", prs: [{ repo: "nbl-ui-platform-libs", url: STEP_1_PR }], partial }, tracked);
    tracker.linkPull("NBF-1", STEP_1_PR, "merged");
    await pool.refreshTracker();
    await pool.refreshTracker();
    const left = entry("NBF-1");
    assert.deepEqual([left.phase, runStatus(left), reasonOf(left).line], ["finished", "needs-you", `Off the escalation list: ${reason}`], partial);
    assert.equal(tracker.ticketOf("NBF-1")?.status, "Backlog", "a partial run's ticket is left open");
  });
});

test("A11-168: a step that moves nowhere forward is not queued twice: the next step's run that declares the same step again needs a person", async () => {
  const { tracker, source: tracked } = stepsTracker();
  const made = await finishedOn({ kind: "ready-pr", prs: [{ repo: "nbl-ui-platform-libs", url: STEP_1_PR }], partial: "step 1 of 3" }, tracked);
  await throughStepTwo(made, tracker, { partial: "step 1 of 3 again" });
  const left = made.entry("NBF-1");
  assert.deepEqual([left.phase, runStatus(left)], ["finished", "needs-you"]);
  assert.equal(reasonOf(left).line, "Off the escalation list: Partial merged: step 1 of 3 again. Step 1 is not after step 1: nothing was queued");
});

test("A11-168: a partial run whose ticket the tracker finished queues no next step, even when the tracker finished it after the board last read it open", async () => {
  const { tracker, source: tracked } = stepsTracker();
  const { pool, entry } = await finishedOn({ kind: "ready-pr", prs: [{ repo: "nbl-ui-platform-libs", url: STEP_1_PR }], partial: "step 1 of 2" }, tracked);
  await pool.refreshTracker();
  assert.equal(entry("NBF-1").trackerState, "unstarted", "the board last read the ticket open, with its pull request open");
  tracker.linkPull("NBF-1", STEP_1_PR, "merged");
  await tracker.complete("NBF-1", "closed by a person");
  await pool.refreshTracker();
  assert.deepEqual([entry("NBF-1").phase, runStatus(entry("NBF-1")), entry("NBF-1").trackerState], ["finished", "completed", "completed"], "the tracker's word on the ticket wins: step 2 is not queued");
});

test("A11-168: a merged partial run that is not queued keeps asking the tracker, so a ticket a person finishes later reads Completed, not Needs you for ever", async () => {
  const { tracker, source: tracked } = stepsTracker();
  const { pool, entry } = await finishedOn({ kind: "ready-pr", prs: [{ repo: "nbl-ui-platform-libs", url: STEP_1_PR }], partial: "the docs" }, tracked);
  tracker.linkPull("NBF-1", STEP_1_PR, "merged");
  await pool.refreshTracker();
  assert.equal(runStatus(entry("NBF-1")), "needs-you");
  await tracker.complete("NBF-1", "finished by hand");
  await pool.refreshTracker();
  assert.equal(runStatus(entry("NBF-1")), "completed");
});

test("A11-168: a run claims its ticket in the tracker as it starts, a planning run too and a review round not, and a refused claim goes to the log while the run goes on", async () => {
  const { tracker, source: tracked } = stepsTracker();
  const made = setup({ max: 1, keys: ["NBF-1"], tickets: {}, source: tracked });
  await made.pool.tick();
  await settled();
  assert.deepEqual(tracker.claimed, [{ key: "NBF-1", claimant: claimantOf(made.settings) }]);
  const refusing: TicketSource = { ...tracked, claim: async () => { throw new Error("Linear answered 500"); } };
  const { value: refused, written } = await withStderrCaptured(async () => {
    const run = setup({ max: 1, keys: ["NBF-1"], tickets: {}, source: refusing });
    await run.pool.tick();
    await settled();
    return run;
  });
  assert.equal(refused.entry("NBF-1").phase, "running", "the claim fails nothing");
  assert.ok(written.includes("ticket:serve: NBF-1 could not be claimed in the tracker: Linear answered 500\n"));
  const planning = stepsTracker();
  const planned = setup({ max: 1, keys: ["NBF-1"], tickets: PLANNER, source: planning.source, planFirst: ["NBF-1"] });
  await planned.pool.tick();
  await settled();
  assert.deepEqual(planning.tracker.claimed.map(({ key }) => key), ["NBF-1"], "a planning run claims the ticket too");
  const plain = setup({ max: 1, keys: ["NBF-1"] });
  await plain.pool.tick();
  assert.equal(plain.entry("NBF-1").phase, "running", "a source with no claim starts the run as before");
});
