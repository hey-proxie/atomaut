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

import { present } from "../../../lib/present.ts";
import type { CodeHost } from "../../../plugins/contracts/code-host.types.ts";
import { runStatus } from "../../board-view/pull-status-and-notes/status-and-holds.ts";
import { waitNote } from "../../board-view/pull-status-and-notes/waits-text.ts";
import { checkNote, reasonOf } from "../../board-view/run-reason.ts";
import { finish, recordPullStates } from "../../queue/queue-transitions.ts";
import { loadReviewerGate } from "../../reviewer-port/reviewer-port.ts";
import { eachCaseAsync } from "../fixtures/each-case.test.support.ts";
import { needsHumanRun, parkedOnQuestion, talkLeftover } from "../fixtures/plan-and-ci-fixture.test.support.ts";
import { asked, jobPage, redCheck, RUNNER_LOST, SECOND_HEAD, TEST_FAILED, withCi } from "../fixtures/plan-and-ci-fixture/failed-checks.test.support.ts";
import { draftRun } from "../fixtures/pull-and-reviewer-fixture.test.support.ts";
import { feedbackPull, ghFor } from "../fixtures/pull-and-reviewer-fixture/described-pulls.test.support.ts";
import { briefWithoutAdvice, finishRound, rerunThenRound, watchRound } from "../fixtures/pull-and-reviewer-fixture/feedback-rounds.test.support.ts";
import { fakeReviewer, REVIEWING } from "../fixtures/pull-and-reviewer-fixture/reviewer-port-fakes.test.support.ts";
import { captureStderr, setup, startedRun } from "../fixtures/run-setup-fixture.test.support.ts";
import { closes } from "../fixtures/run-setup-fixture/herdr-screens-and-calls.test.support.ts";
import { approvedPr } from "../fixtures/run-setup-fixture/pull-urls.test.support.ts";
import { draftOfNbf1, withBlockerOn } from "../fixtures/tracker-and-writer-fixture.test.support.ts";
import { FIRST_HEAD } from "../fixtures/tracker-and-writer-fixture/review-records.test.support.ts";
import { herdrName, ticketDirectory } from "../pool.ts";

const PR_2 = { repo: "nbl-ui-netbox", url: "https://github.com/x/nbl-ui-netbox/pull/2" };
const MAIN = "x/nbl-ui-netbox";
const HELD_NOTE = "ui is red on main / not this run's";

/** NBF-1 ended needs-human on a pull request whose `ui` is red, held by a first watch because `ui` is red on main. */
async function needsHumanRunHeldOnMain() {
  const pulls: Record<number, unknown> = { 1: feedbackPull({ head: FIRST_HEAD, checks: [redCheck("ui", 41)] }) };
  const ci = withCi(ghFor(pulls), { 41: TEST_FAILED });
  ci.host.seedDefaultBranch(MAIN, ["ui"], { passing: [], pending: [] });
  const context = await needsHumanRun(ci);
  await watchRound(context.pool);
  return { pulls, ci, ctx: context };
}

/** Two finished runs, each Awaiting review on a pull request whose `ui` is red, held by a first watch because `ui` is red on main. */
async function twoRunsHeldOnMain() {
  const pulls: Record<number, unknown> = { 1: feedbackPull({ head: FIRST_HEAD, checks: [redCheck("ui", 41)] }), 2: feedbackPull({ head: SECOND_HEAD, checks: [redCheck("ui", 42)] }) };
  const ci = withCi(ghFor(pulls), { 41: TEST_FAILED, 42: TEST_FAILED });
  ci.host.seedDefaultBranch(MAIN, ["ui"], { passing: ["typecheck"], pending: [] });
  const context = setup({ max: 2, keys: ["NBF-1", "NBF-2"], tickets: {}, gh: ci });
  await context.pool.tick();
  const firstFinished = finish(context.store.get(), "NBF-1", { outcome: { kind: "reviewed", prs: [approvedPr] }, now: 100 });
  context.store.set(finish(firstFinished, "NBF-2", { outcome: { kind: "reviewed", prs: [PR_2] }, now: 100 }));
  await watchRound(context.pool);
  for (const [key, pr, head] of [["NBF-1", approvedPr, FIRST_HEAD], ["NBF-2", PR_2, SECOND_HEAD]] as const) {
    assert.deepEqual(context.entry(key).checkHeads, { [pr.url]: { head, step: "not-ours", note: HELD_NOTE, notOurs: { ui: null }, waitingOnMain: ["ui"], unowned: { ui: ["not ok 3 - git spawn classification", "AssertionError: expected 1 to equal 2"] } } }, `${key} is held as red on main, and records which check it waits on, and, with no owner named, its error lines for a fix ticket (A11-428)`);
    assert.deepEqual([context.entry(key).phase, context.entry(key).rounds], ["finished", undefined], `${key} has no round`);
  }
  return { ...context, ci, pulls };
}

test("A11-215: when main reports the check green again, every pull request held on it is updated from main once, with no round and no rerun, and its card says so", async () => {
  const { ci, entry, pool } = await twoRunsHeldOnMain();
  assert.deepEqual(asked(ci), [], "while ui is red on main nothing is updated");
  await watchRound(pool);
  assert.deepEqual(asked(ci), [], "nor when main has stopped failing it but has not said it passes");
  ci.host.seedDefaultBranch(MAIN, [], { passing: ["ui"], pending: [] });
  await watchRound(pool);
  await watchRound(pool);
  await watchRound(pool);
  assert.deepEqual(asked(ci), [[approvedPr.url, FIRST_HEAD], [PR_2.url, SECOND_HEAD]], "each pull request is updated once, for the head it was read at, however many watches read it");
  const checkRound = (key: string, pr: typeof approvedPr, head: string) => {
    assert.deepEqual([entry(key).phase, entry(key).rounds, entry(key).feedback], ["finished", undefined, undefined], `${key}: no worker turn`);
    assert.deepEqual(entry(key).checkHeads, { [pr.url]: { head, step: "updated", note: "main is green again: updated from main" } });
    assert.equal(checkNote(entry(key)), "main is green again: updated from main", `${key}: the card says why its checks run again`);
  };
  for (const [key, pr, head] of [["NBF-1", approvedPr, FIRST_HEAD], ["NBF-2", PR_2, SECOND_HEAD]] as const) checkRound(key, pr, head);
  assert.deepEqual(ci.reruns, [], "a rerun builds the same merge ref: none is made");
});

test("A11-215: a held pull request whose update conflicts gets the conflict round, and the other is still updated", async () => {
  const { ci, entry, pool } = await twoRunsHeldOnMain();
  ci.host.seedDefaultBranch(MAIN, [], { passing: ["ui"], pending: [] });
  ci.host.branchUpdates.answers.set(approvedPr.url, { kind: "conflict" });
  await watchRound(pool);
  assert.deepEqual([entry("NBF-1").phase, entry("NBF-1").rounds, entry("NBF-1").feedback], ["running", 1, `${approvedPr.url} conflicts with its base branch main.`], "NBF-1 is queued the conflict round, and the brief names no check");
  assert.deepEqual([entry("NBF-2").phase, entry("NBF-2").checkHeads?.[PR_2.url]?.step], ["finished", "updated"], "NBF-2 is updated");
  assert.deepEqual(asked(ci), [[approvedPr.url, FIRST_HEAD], [PR_2.url, SECOND_HEAD]]);
});

test("A11-215: a run the board does not watch, parked on a question, is resumed with the conflict line when its held pull request cannot be updated from main", async () => {
  const { ci, ctx } = await needsHumanRunHeldOnMain();
  assert.deepEqual([ctx.entry("NBF-1").phase, ctx.entry("NBF-1").checkHeads?.[approvedPr.url]?.waitingOnMain], ["finished", ["ui"]], "held on main, with no round");
  ci.host.seedDefaultBranch(MAIN, [], { passing: ["ui"], pending: [] });
  ci.host.branchUpdates.answers.set(approvedPr.url, { kind: "conflict" });
  await watchRound(ctx.pool);
  assert.deepEqual([ctx.entry("NBF-1").phase, ctx.entry("NBF-1").rounds, ctx.entry("NBF-1").feedback], ["running", 1, `${approvedPr.url} conflicts with its base branch main.`]);
});

test("A11-215: the push the board makes to a run that ended needs-human is no person's answer: once the watch reads the new head, the question is still open", async () => {
  const { pulls, ci, ctx } = await needsHumanRunHeldOnMain();
  ci.host.seedDefaultBranch(MAIN, [], { passing: ["ui"], pending: [] });
  await watchRound(ctx.pool);
  assert.equal(ctx.entry("NBF-1").checkHeads?.[approvedPr.url]?.step, "updated");
  pulls[1] = feedbackPull({ head: SECOND_HEAD, checks: [] });
  await watchRound(ctx.pool);
  assert.deepEqual([ctx.entry("NBF-1").pullHeads?.[approvedPr.url]?.head, ctx.entry("NBF-1").outcomeHeads?.[approvedPr.url]], [SECOND_HEAD, SECOND_HEAD], "the outcome head followed the update");
  assert.notEqual(reasonOf(ctx.entry("NBF-1")).line, "Answered: awaiting review", "and the run does not read as answered");
});

test("A11-154: a conflict and a rerun in one watch queue the conflict round and still record the rerun, so it is not made twice", async () => {
  const pulls: Record<number, unknown> = { 1: feedbackPull({ head: FIRST_HEAD, mergeable: "CONFLICTING", mergeStateStatus: "DIRTY", checks: [redCheck("test", 11)] }) };
  const ci = withCi(ghFor(pulls), { 11: RUNNER_LOST });
  const context = await needsHumanRun(ci);
  await watchRound(context.pool);
  assert.deepEqual([context.entry("NBF-1").phase, context.entry("NBF-1").feedback, ci.reruns.length], ["running", `Conflict 1 on #1:\n${approvedPr.url} conflicts with its base branch main.`, 1]);
  assert.equal(context.entry("NBF-1").checkHeads?.[approvedPr.url]?.step, "rerun");
});

test("A11-154: Respond to review on a run that ended needs-human queues a round that resumes its worker, whatever the run ended on", async () => {
  const context = await needsHumanRun(ghFor({ 1: feedbackPull({ head: FIRST_HEAD }) }));
  await context.pool.respond("NBF-1");
  assert.deepEqual([context.entry("NBF-1").phase, context.entry("NBF-1").asked, context.entry("NBF-1").review, context.entry("NBF-1").session], ["queued", true, [approvedPr], "session-t-nbf-1"]);
  await context.pool.tick();
  assert.equal(context.entry("NBF-1").phase, "running", "and the round starts");
  const start = present(context.fakeHerdr.calls.findLast((commandArguments) => commandArguments.includes("start")), "the last herdr start call");
  assert.deepEqual(start.slice(start.indexOf("--resume"), start.indexOf("--resume") + 2), ["--resume", "session-t-nbf-1"]);
});

test("A11-154: Respond to review on a parked run closes its workspace first, once, and then queues the round; a workspace herdr will not close leaves it parked and says why", async () => {
  const context = await parkedOnQuestion(ghFor({ 1: feedbackPull({ head: FIRST_HEAD }) }));
  context.fakeHerdr.refused.add("close");
  await assert.rejects(() => context.pool.respond("NBF-1"), /herdr could not close NBF-1's workspace/);
  assert.deepEqual([context.entry("NBF-1").phase, context.entry("NBF-1").workspace], ["finished", "w2"], "still parked, no round");
  context.fakeHerdr.refused.clear();
  context.fakeHerdr.calls.length = 0;
  await context.pool.respond("NBF-1");
  assert.equal(closes(context.fakeHerdr, "w2"), 1, "the workspace is closed once");
  assert.deepEqual([context.entry("NBF-1").phase, context.entry("NBF-1").workspace, context.entry("NBF-1").asked], ["queued", undefined, true]);
  await assert.rejects(() => context.pool.respond("NBF-1"), /a round is already queued for NBF-1/, "a second press says a round is queued");
  assert.equal(closes(context.fakeHerdr, "w2"), 1);
});

test("A11-154: Respond to review that cannot act says why and closes nothing: no pull request open, a settled ticket, a run still running", async () => {
  const merged = await parkedOnQuestion(ghFor({ 1: feedbackPull({ head: FIRST_HEAD }) }));
  merged.store.set(recordPullStates(merged.store.get(), new Map([["NBF-1", { [approvedPr.url]: "merged" }]])));
  merged.fakeHerdr.calls.length = 0;
  await assert.rejects(() => merged.pool.respond("NBF-1"), /NBF-1 has no pull request open/);
  assert.deepEqual(merged.fakeHerdr.calls, [], "the parked workspace of a run Respond cannot act on is left open");
  const settled = await needsHumanRun(ghFor({ 1: feedbackPull({ head: FIRST_HEAD }) }));
  settled.store.set({ ...settled.store.get(), entries: settled.store.get().entries.map((storeEntry) => ({ ...storeEntry, trackerState: "completed" })) });
  await assert.rejects(() => settled.pool.respond("NBF-1"), /NBF-1's ticket is completed in the tracker/);
  const running = setup({ max: 1, keys: ["NBF-1"] });
  await running.pool.tick();
  await assert.rejects(() => running.pool.respond("NBF-1"), /NBF-1 is still running/);
  await assert.rejects(() => running.pool.respond("NBF-9"), /NBF-9 is not on the board/);
});

test("A11-154: Respond to review on a draft acts as Approve", async () => {
  const context = await draftRun(ghFor({ 1: feedbackPull() }));
  await context.pool.respond("NBF-1");
  assert.deepEqual([context.entry("NBF-1").phase, context.entry("NBF-1").review, context.entry("NBF-1").asked, context.entry("NBF-1").feedback], ["queued", [approvedPr], undefined, undefined], "the approved round, not an asked one");
});

test("A11-154: a round never starts beside a Talk session that is working: it stays queued, says what it waits for, and starts once the session has ended", async () => {
  const context = await needsHumanRun(ghFor({ 1: feedbackPull({ head: FIRST_HEAD }) }));
  await context.pool.respond("NBF-1");
  context.fakeHerdr.extra.push(talkLeftover("working"));
  context.fakeHerdr.calls.length = 0;
  await context.pool.tick();
  assert.deepEqual([context.entry("NBF-1").phase, context.entry("NBF-1").sessionWait], ["queued", "Waits for the Talk session in w9 to end"]);
  assert.equal(waitNote(context.entry("NBF-1"), context.store.get().entries), "Waits for the Talk session in w9 to end");
  assert.equal(runStatus(context.entry("NBF-1"), context.store.get().entries), "blocked");
  assert.deepEqual(context.fakeHerdr.calls.filter((commandArguments) => commandArguments.includes("start") || commandArguments.includes("create") || commandArguments.includes("close")), [], "nothing is started, and the working Talk is not closed");
  await context.pool.tick();
  assert.equal(context.entry("NBF-1").phase, "queued", "and it waits on the next pass too");
  context.fakeHerdr.extra.length = 0;
  await context.pool.tick();
  assert.deepEqual([context.entry("NBF-1").phase, context.entry("NBF-1").sessionWait], ["running", undefined], "the Talk ended: the round starts, holding no wait");
});

test("A11-154: a leftover that is idle, done or has no pane is closed before the round starts, in the log and on the run, and its note goes when the round ends", async () => {
  await eachCaseAsync(([["idle", talkLeftover("idle")], ["done", talkLeftover("done")], ["no pane, held by the run's name alone", talkLeftover("unknown", { without: ["name", "session"] })],
    ["held by the session alone, under another name", talkLeftover("idle", { label: "claude", without: ["name"] })]] as const), async ([why, leftover]) => {
    const context = await needsHumanRun(ghFor({ 1: feedbackPull({ head: FIRST_HEAD }) }));
    await context.pool.respond("NBF-1");
    context.fakeHerdr.extra.push(leftover);
    context.fakeHerdr.calls.length = 0;
    const logged = await captureStderr(async () => { await context.pool.tick(); });
    assert.equal(closes(context.fakeHerdr, "w9"), 1, `${why}: closed by its id`);
    const closeAt = context.fakeHerdr.calls.findIndex((commandArguments) => commandArguments.includes("close") && commandArguments.includes("w9"));
    assert.ok(closeAt < context.fakeHerdr.calls.findIndex((commandArguments) => commandArguments.includes("create")), `${why}: before the round's workspace is opened`);
    assert.deepEqual([context.entry("NBF-1").phase, context.entry("NBF-1").sessionNote], ["running", "Closed the Talk session in w9 before this round"], why);
    assert.ok(logged.some((line) => line.includes("NBF-1: Closed the Talk session in w9 before this round")), `${why}: said in the log`);
    await finishRound(context);
    assert.equal(context.entry("NBF-1").sessionNote, undefined, `${why}: the round's note is dropped when it ends`);
  });
});

test("A11-154: what is not the run's own is left alone, and a workspace herdr will not close holds the round back, saying why", async () => {
  const context = await needsHumanRun(ghFor({ 1: feedbackPull({ head: FIRST_HEAD }) }));
  await context.pool.respond("NBF-1");
  context.fakeHerdr.extra.push(talkLeftover("idle", { workspace_id: "w7", label: "t-nbf-2", name: "t-nbf-2", session: "session-t-nbf-2" }));
  context.fakeHerdr.calls.length = 0;
  await context.pool.tick();
  assert.equal(closes(context.fakeHerdr, "w7"), 0, "another run's idle workspace is not this run's leftover");
  assert.equal(context.entry("NBF-1").phase, "running");
  const held = await needsHumanRun(ghFor({ 1: feedbackPull({ head: FIRST_HEAD }) }));
  await held.pool.respond("NBF-1");
  held.fakeHerdr.extra.push(talkLeftover("idle"));
  held.fakeHerdr.refused.add("close");
  await held.pool.tick();
  assert.match(held.entry("NBF-1").sessionWait ?? "", /^Waits for the Talk session in w9: herdr would not close it \(/);
  assert.equal(held.entry("NBF-1").phase, "queued");
  held.fakeHerdr.refused.clear();
  await held.pool.tick();
  assert.deepEqual([held.entry("NBF-1").phase, held.entry("NBF-1").sessionWait], ["running", undefined], "and starts once herdr closes it");
});

test("A11-154: a Talk session never starts beside a working agent that holds the run's session, and starts once it is closed", async () => {
  const { pool, fakeHerdr, entry } = await draftOfNbf1();
  pool.talk("NBF-1");
  fakeHerdr.extra.push(talkLeftover("working"));
  await pool.tick();
  assert.deepEqual([entry("NBF-1").phase, entry("NBF-1").sessionWait], ["queued", "Waits for the Talk session in w9 to end"]);
  assert.equal(fakeHerdr.calls.filter((commandArguments) => commandArguments.includes("start")).length, 0);
  fakeHerdr.extra[0].status = "idle";
  await pool.tick();
  assert.deepEqual([entry("NBF-1").phase, entry("NBF-1").sessionNote], ["running", "Closed the Talk session in w9 before this talk session"]);
});

test("A11-154: a Talk is refused while a round of the run is queued or running, and the refusal names the round", async () => {
  const context = await needsHumanRun(ghFor({ 1: feedbackPull({ head: FIRST_HEAD }) }));
  await context.pool.respond("NBF-1");
  assert.throws(() => context.pool.talk("NBF-1"), /NBF-1 has a review round queued: talk to it once the round has ended, as the round and a talk session would share one session/);
  await context.pool.tick();
  assert.throws(() => context.pool.talk("NBF-1"), /NBF-1 has a review round running/);
  assert.equal(context.entry("NBF-1").talk, undefined, "and nothing changed");
  await finishRound(context);
  context.pool.talk("NBF-1");
  assert.equal(context.entry("NBF-1").talk, true, "once the round has ended it is allowed");
  await context.pool.tick();
  assert.equal(context.entry("NBF-1").phase, "running");
  const before = context.store.get();
  context.pool.talk("NBF-1");
  assert.equal(context.store.get(), before, "a running Talk is no round, and a second press changes nothing and is not refused (A11-171)");
});

test("A11-154: a parked run whose agent drops out of herdr's listing has its workspace closed by its id as it is unparked, so no leftover keeps its name", async () => {
  const context = await parkedOnQuestion(ghFor({ 1: feedbackPull({ head: FIRST_HEAD }) }));
  context.fakeHerdr.calls.length = 0;
  context.status.delete(herdrName("NBF-1"));
  await context.pool.tick();
  assert.equal(context.entry("NBF-1").workspace, "w2", "one look missing it is not gone");
  await context.pool.tick();
  assert.deepEqual([context.entry("NBF-1").workspace, closes(context.fakeHerdr, "w2")], [undefined, 1], "two looks in a row: unparked, and its workspace closed");
  assert.equal(context.entry("NBF-1").outcome?.kind, "needs-human", "it keeps its outcome");
  const refused = await parkedOnQuestion(ghFor({ 1: feedbackPull({ head: FIRST_HEAD }) }));
  refused.fakeHerdr.refused.add("close");
  refused.fakeHerdr.reasons.set("close", "workspace is busy");
  refused.status.delete(herdrName("NBF-1"));
  await refused.pool.tick();
  const logged = await captureStderr(async () => { await refused.pool.tick(); });
  assert.equal(refused.entry("NBF-1").workspace, undefined, "a close herdr refuses still unparks the run, as it did");
  assert.ok(logged.some((line) => line.includes("NBF-1: its workspace w2 could not be closed as the run was unparked (workspace is busy)")), logged.join("\n"));
  const gone = await parkedOnQuestion(ghFor({ 1: feedbackPull({ head: FIRST_HEAD }) }));
  gone.fakeHerdr.refused.add("close");
  gone.status.delete(herdrName("NBF-1"));
  await gone.pool.tick();
  assert.deepEqual(await captureStderr(async () => { await gone.pool.tick(); }), [], "a workspace that is gone already is no refusal worth saying");
});

test("A11-154 Done-when: a stacked pull request whose checks fail after its base merges is fixed by a round that starts by itself, and the reviewer then reviews the new head", async () => {
  await loadReviewerGate();
  const { port, starts } = fakeReviewer();
  const stacked = { base: "nbf-0-fit", blocker: "OPEN", edits: [] as string[][] };
  const pulls: Record<number, unknown> = { 1: feedbackPull({ head: FIRST_HEAD, base: stacked.base }) };
  const answers = ghFor(pulls);
  const sweeping: CodeHost = { ...answers.codeHost, sweepRetargets: async ({ urls, stacked: bases }) => {
    if (stacked.blocker === "MERGED" && bases.has(stacked.base)) {
      stacked.edits.push([...urls]);
      stacked.base = "main";
    }
    return {};
  } };
  const ci = withCi({ ...answers, codeHost: sweeping }, { 11: TEST_FAILED });
  const context = setup({ max: 1, keys: ["NBF-1"], tickets: REVIEWING, gh: ci, reviewerPort: port });
  await context.pool.tick();
  context.status.set(herdrName("NBF-1"), "idle");
  writeFileSync(join(ticketDirectory(context.settings, "NBF-1"), "outcome.json"), JSON.stringify({ kind: "ready-pr", prs: [approvedPr] }));
  await context.pool.tick();
  context.status.delete(herdrName("NBF-1"));
  withBlockerOn(context.store, "NBF-1", "nbf-0-fit");
  const directory = ticketDirectory(context.settings, "NBF-1");

  await watchRound(context.pool);
  assert.deepEqual([context.entry("NBF-1").phase, starts.map((ref) => ref.head)], ["finished", [FIRST_HEAD]]);

  stacked.blocker = "MERGED";
  await context.pool.retargetStacked();
  assert.deepEqual(stacked.edits, [[approvedPr.url]], "the sweep moves the one pull request of the run");
  pulls[1] = feedbackPull({ head: FIRST_HEAD, base: "main", checks: [redCheck("test", 11)] });

  await rerunThenRound(context.pool);
  assert.deepEqual([context.entry("NBF-1").phase, context.entry("NBF-1").rounds], ["running", 1]);
  assert.equal(briefWithoutAdvice(context.entry("NBF-1").feedback), [`test failed on the head commit of ${approvedPr.url}:`, "  not ok 3 - git spawn classification", "  AssertionError: expected 1 to equal 2"].join("\n"));
  assert.match(readFileSync(join(directory, "brief.md"), "utf8"), /^> {3}AssertionError: expected 1 to equal 2$/m);
  assert.equal(context.fakeHerdr.calls.filter((commandArguments) => commandArguments.includes("start")).length, 2, "the first run and the round");

  pulls[1] = feedbackPull({ head: SECOND_HEAD, base: "main" });
  await finishRound({ ...context, dir: directory });
  assert.equal(context.entry("NBF-1").outcome?.kind, "reviewed", "the round ended reviewed");
  await context.pool.reviewNewHeads();
  assert.deepEqual(starts.map((ref) => ref.head), [FIRST_HEAD, SECOND_HEAD], "the reviewer reviews the new head");
  assert.deepEqual(ci.reruns, [[jobPage(11)]], "and nothing was rerun by hand: the board reran the red job once, before the round (A11-300)");
});

test("a worker's brief has it capture a changed page on a machine with tickets.capture, and says nothing of capture otherwise", async () => {
  const plain = await startedRun();
  assert.doesNotMatch(readFileSync(join(plain.dir, "brief.md"), "utf8"), /ticket:capture/);
  const capturing = await startedRun({ tickets: { capture: true } });
  assert.match(readFileSync(join(capturing.dir, "brief.md"), "utf8"), /pnpm ui:build && node src\/bin\.ts ticket:capture <route> --size 1280x800/);
});
