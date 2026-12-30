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
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { runStatus } from "../../board-view/pull-status-and-notes/status-and-holds.ts";
import { readReviewerMemory, REVIEWER_LOGIN, reviewerMemoryPath, type ReviewerPort, type ReviewerRef } from "../../reviewer-port/reviewer-port.ts";
import { eachCaseAsync } from "../fixtures/each-case.test.support.ts";
import { finishRunning } from "../fixtures/plan-and-ci-fixture.test.support.ts";
import { readyRun, reviewedRun } from "../fixtures/pull-and-reviewer-fixture.test.support.ts";
import { feedbackPull, ghFor } from "../fixtures/pull-and-reviewer-fixture/described-pulls.test.support.ts";
import { finishRound, roundStarted } from "../fixtures/pull-and-reviewer-fixture/feedback-rounds.test.support.ts";
import { fakeReviewer, idleTeardown, idleVerdict, REVIEWING } from "../fixtures/pull-and-reviewer-fixture/reviewer-port-fakes.test.support.ts";
import { at, captureStderr, endedOn, settled, setup } from "../fixtures/run-setup-fixture.test.support.ts";
import { closes } from "../fixtures/run-setup-fixture/herdr-screens-and-calls.test.support.ts";
import { PLANNER } from "../fixtures/run-setup-fixture/planner-settings.test.support.ts";
import { approvedPr } from "../fixtures/run-setup-fixture/pull-urls.test.support.ts";
import { doneRun, doneTracker } from "../fixtures/tracker-and-writer-fixture/state-tracker.test.support.ts";
import { herdrName, parseOutcome, ticketDirectory } from "../pool.ts";
import type { ReasonedOutcome } from "./reviewer-starts-and-verdicts.types.ts";

test("a restarted pool starts no second reviewer on a head it already reviewed", async () => {
  const { port, starts } = fakeReviewer();
  const pulls = { 1: feedbackPull() };
  const gh = ghFor(pulls);
  const context = await readyRun(gh, { tickets: REVIEWING, reviewerPort: port });
  await context.pool.watchFeedback();
  await roundStarted();
  assert.deepEqual(starts.map((ref) => ref.head), ["h1"], "the reviewer starts once for h1");
  await context.restart().watchFeedback();
  await roundStarted();
  assert.deepEqual(starts.map((ref) => ref.head), ["h1"], "a restarted pool does not start a second reviewer on h1");
  pulls[1] = feedbackPull({ head: "h2" });
  await context.restart().watchFeedback();
  await roundStarted();
  assert.deepEqual(starts.map((ref) => ref.head), ["h1", "h2"], "a head it has not reviewed is still reviewed after the restart");
});

test("a reviewer is recorded before it starts: an instance stopped while it started one starts no second one after the restart", async () => {
  const starts: ReviewerRef[] = [];
  const port: ReviewerPort = { async start(ref) { starts.push(ref); throw new Error("SIGTERM"); }, live: async () => false, ...idleTeardown, ...idleVerdict };
  const context = await readyRun(ghFor({ 1: feedbackPull() }), { tickets: REVIEWING, reviewerPort: port });
  await assert.rejects(() => context.pool.watchFeedback(), /SIGTERM/);
  assert.ok(readReviewerMemory(reviewerMemoryPath(context.settings.stateDir)).memory.started.has(`${approvedPr.url}@h1`), "on disk before the start");
  await context.restart().watchFeedback();
  await roundStarted();
  assert.deepEqual(starts.map((ref) => ref.head), ["h1"], "the reviewer for h1 is started once");
});

test("a reviewer herdr still lists for the head is adopted, not started, and stays adopted across a restart", async () => {
  const starts: ReviewerRef[] = [];
  let isListed = true;
  const port: ReviewerPort = { async start(ref) { starts.push(ref); return { label: "reviewer-7" }; }, live: async ({ head }) => isListed && head === "h1", ...idleTeardown, ...idleVerdict };
  const context = await readyRun(ghFor({ 1: feedbackPull() }), { tickets: REVIEWING, reviewerPort: port });
  await context.pool.watchFeedback();
  await roundStarted();
  assert.deepEqual(starts, [], "the reviewer already running for h1 is adopted");
  assert.ok(readReviewerMemory(reviewerMemoryPath(context.settings.stateDir)).memory.started.has(`${approvedPr.url}@h1`), "and remembered as started");
  isListed = false;
  await context.restart().watchFeedback();
  await roundStarted();
  assert.deepEqual(starts, [], "a restart after it finished starts none for h1");
});

test("a reviewer start the port refuses is not remembered, so the next watch tries again", async () => {
  const starts: ReviewerRef[] = [];
  let isRefuse = true;
  const port: ReviewerPort = { async start(ref) { starts.push(ref); return isRefuse ? { refusal: "herdr did not list the session" } : { label: "reviewer-7" }; }, live: async () => false, ...idleTeardown, ...idleVerdict };
  const context = await readyRun(ghFor({ 1: feedbackPull() }), { tickets: REVIEWING, reviewerPort: port });
  await captureStderr(async () => { await context.pool.watchFeedback(); await roundStarted(); });
  assert.equal(readReviewerMemory(reviewerMemoryPath(context.settings.stateDir)).memory.started.size, 0);
  isRefuse = false;
  await context.restart().watchFeedback();
  await roundStarted();
  assert.equal(starts.length, 2, "refused once, then started");
});

test("a restarted pool asks for no second round for a verdict it already answered", async () => {
  const { port } = fakeReviewer();
  const gh = ghFor({ 1: feedbackPull({ reviews: [{ state: "CHANGES_REQUESTED", submittedAt: at(200), author: { login: REVIEWER_LOGIN }, commit: { oid: "h1" } }] }) });
  const context = await readyRun(gh, { tickets: REVIEWING, reviewerPort: port });
  await context.pool.watchFeedback();
  await roundStarted();
  assert.deepEqual([context.entry("NBF-1").phase, context.entry("NBF-1").rounds], ["running", 1], "the reviewer's changes are asked for once");
  await finishRound(context);
  assert.equal(context.entry("NBF-1").outcome?.kind, "reviewed", "the round ends reviewed again");
  await context.restart().watchFeedback();
  await roundStarted();
  assert.deepEqual([context.entry("NBF-1").phase, context.entry("NBF-1").rounds], ["finished", 1], "a restarted pool asks no second round for the verdict it already answered");
});

test("a machine with tickets.drafts true starts no reviewer, and one with tickets.drafts false does", async () => {
  await eachCaseAsync(([true, false]), async (drafts) => {
    const { port, starts } = fakeReviewer();
    const gh = ghFor({ 1: feedbackPull() });
    const context = await readyRun(gh, { tickets: { reviewer: "atomic", drafts }, reviewerPort: port });
    gh.host.calls.length = 0;
    await context.pool.watchFeedback();
    await roundStarted();
    assert.equal(starts.length, drafts ? 0 : 1, `drafts ${drafts}: the reviewer starts`);
    assert.equal(gh.host.calls.some((call) => call.startsWith("readReviewState")), !drafts, `drafts ${drafts}: the pull request is read for a reviewer only when drafts is off`);
  });
});

test("the reviewer's own review never moves feedbackAt: its comment after the round ended starts no round, and a person's comment after the round still does", async () => {
  await eachCaseAsync(([["the reviewer's comment alone", 50, undefined], ["a person's comment after the round", 150, 1]] as const), async ([why, commentAt, rounds]) => {
    const gh = ghFor({ 1: feedbackPull({
      reviews: [{ state: "COMMENTED", submittedAt: at(300), author: { login: REVIEWER_LOGIN }, commit: { oid: "h1" } }],
      comments: [{ createdAt: at(commentAt), author: { login: "alice" } }],
    }) });
    const context = await readyRun(gh, { tickets: REVIEWING, reviewerPort: fakeReviewer().port });
    await context.pool.watchFeedback();
    await roundStarted();
    assert.equal(context.entry("NBF-1").rounds, rounds, why);
  });
});

test("the reviewer's verdict on the head reaches the worker: changes requested starts a round that names the reviewer, and an approval starts none", async () => {
  await eachCaseAsync(([["CHANGES_REQUESTED", 1], ["APPROVED", undefined]] as const), async ([state, rounds]) => {
    const context = await reviewedRun(fakeReviewer().port, { 1: feedbackPull({ reviews: [{ state, submittedAt: at(200), author: { login: REVIEWER_LOGIN }, commit: { oid: "h1" } }] }) });
    assert.equal(context.entry("NBF-1").rounds, rounds, state);
    if (rounds !== undefined) assert.ok(context.entry("NBF-1").feedback?.includes(`${REVIEWER_LOGIN} requested changes on ${approvedPr.url} at h1`), state);
  });
});

test("a reviewer memory file that cannot be read is said once in the board's log, nothing is remembered from it, and a valid one is written over it", async () => {
  const { port, starts } = fakeReviewer();
  const context = await readyRun(ghFor({ 1: feedbackPull() }), { tickets: REVIEWING, reviewerPort: port });
  await context.pool.watchFeedback();
  await roundStarted();
  assert.equal(starts.length, 1, "the reviewer starts once");
  writeFileSync(reviewerMemoryPath(context.settings.stateDir), "{ not json");
  const logged = await captureStderr(async () => {
    await context.restart().watchFeedback();
    await roundStarted();
    await context.restart().watchFeedback();
    await roundStarted();
  });
  assert.equal(starts.length, 2, "nothing is remembered from the unreadable file, so the restarted pool starts once more; the next restart remembers it");
  const said = logged.filter((line) => line.includes("cannot be read"));
  assert.equal(said.length, 1, "said once");
  assert.ok(said[0].includes("reviewers.json"), "the log names the file");
});

test("a checked outcome is read with its reason, ends the run Checked rather than Needs you, and closes its workspace at once", async () => {
  assert.deepEqual(parseOutcome(JSON.stringify({ kind: "checked", reason: "the toast already shows" })), { kind: "checked", reason: "the toast already shows" });
  const { entry, fakeHerdr } = await endedOn({ kind: "checked", reason: "the toast already shows" }, { max: 1, keys: ["NBF-1", "NBF-2"] });
  assert.deepEqual([entry("NBF-1").phase, entry("NBF-1").outcome], ["finished", { kind: "checked", reason: "the toast already shows" }]);
  assert.equal(runStatus(entry("NBF-1")), "checked", "nothing is asked of the person");
  assert.deepEqual([entry("NBF-1").workspace, entry("NBF-1").pane], [undefined, undefined], "not parked: nobody will answer its agent");
  assert.equal(closes(fakeHerdr, "w1"), 1, "its workspace is closed as the outcome is recorded");
  assert.equal(entry("NBF-2").phase, "running", "the slot it freed is filled");
});

test("a parked run whose worker then writes checked or planned has its workspace closed as that outcome is recorded", async () => {
  const { pool, status, entry, settings, fakeHerdr } = await endedOn({ kind: "needs-human", reason: "which colour?" });
  assert.equal(closes(fakeHerdr, "w1"), 0, "POSITIVE CONTROL: a needs-human run stays open for the person's answer");
  status.set(herdrName("NBF-1"), "working");
  await pool.tick();
  writeFileSync(join(ticketDirectory(settings, "NBF-1"), "outcome.json"), JSON.stringify({ kind: "checked", reason: "the person said it is fixed already" }));
  status.set(herdrName("NBF-1"), "idle");
  await pool.tick();
  assert.deepEqual([entry("NBF-1").outcome?.kind, entry("NBF-1").workspace], ["checked", undefined]);
  assert.equal(closes(fakeHerdr, "w1"), 1);
});

test("A11-91: a done outcome is read with its reason and evidence, and a bare or evidence-less done is needs-human naming what it lacks", () => {
  const evidence = ["npm test: 12 pass", "the toast shows on refresh (read src/toast.ts:40)"];
  assert.deepEqual(parseOutcome(JSON.stringify({ kind: "done", reason: "every Done-when holds", evidence })), { kind: "done", reason: "every Done-when holds", evidence });
  for (const bad of [{ kind: "done", reason: "verified" }, { kind: "done", reason: "verified", evidence: [] }, { kind: "done", reason: "verified", evidence: ["  "] }]) {
    const read = parseOutcome(JSON.stringify(bad));
    assert.match(read.kind === "needs-human" ? read.reason : read.kind, /^the worker's outcome file is not valid: done (needs evidence|evidence\[0\] needs)/, "the reason names the evidence it lacks");
  }
  const bare = parseOutcome(JSON.stringify({ kind: "done", evidence: ["e"] }));
  assert.match(bare.kind === "needs-human" ? bare.reason : "", /done needs reason: a string, you wrote no reason/);
});

test("A11-91: a done outcome completes its ticket through the tracker, posts the reason and evidence on it, closes the workspace, and the run is Completed", async () => {
  const made = doneTracker();
  const evidence = ["npm test: 12 pass", "the toast shows on refresh (read src/toast.ts:40)"];
  const { entry, fakeHerdr, pool } = await doneRun({ kind: "done", reason: "every Done-when holds", evidence }, made);
  await settled();
  assert.equal(made.calls.length, 1, "the tracker is asked once");
  assert.equal(made.calls[0].op, "complete");
  const [key, comment] = made.calls[0].args as [string, string];
  assert.equal(key, "NBF-1");
  assert.equal(comment, "every Done-when holds\n\nEvidence:\n- npm test: 12 pass\n- the toast shows on refresh (read src/toast.ts:40)\n\nCompleted by the ticket board on the worker's verified outcome.");
  assert.equal(made.current.get("NBF-1"), "Done", "the ticket is in the completed state");
  assert.equal(entry("NBF-1").movedFrom, undefined, "its move is cleared, so nothing puts the ticket back");
  assert.deepEqual([entry("NBF-1").phase, entry("NBF-1").outcome?.kind], ["finished", "done"]);
  assert.equal(runStatus(entry("NBF-1")), "completed");
  assert.equal(closes(fakeHerdr, "w1"), 1, "its workspace is closed as the outcome is recorded");
  assert.equal(made.current.get("NBF-1"), "Done", "and no restore put it back to Todo after the completion");
  void pool;
});

test("A11-91: a checked outcome leaves its ticket open: the tracker is not asked to complete it, and the ticket goes back to where it was", async () => {
  const made = doneTracker();
  const { entry } = await doneRun({ kind: "checked", reason: "nothing to change" }, made);
  await settled();
  assert.deepEqual(made.calls, [], "no completion, no comment");
  assert.equal(made.current.get("NBF-1"), "Todo", "checked is not finished: the ticket is put back where the board found it");
  assert.equal(runStatus(entry("NBF-1")), "checked");
});

/**
 * Give NBF-1 the sub-issues the tracker reports for it while its run is live, as a child opened after the ticket was queued would.
 * @param made the setup whose queue holds NBF-1
 * @param children the keys of the sub-issues
 */
const withOpenChildren = (made: ReturnType<typeof setup>, children: string[]) => {
  const queue = made.store.get();
  made.store.set({ ...queue, entries: queue.entries.map((entry) => (entry.ticket.key === "NBF-1" ? { ...entry, ticket: { ...entry.ticket, children } } : entry)) });
};

test("A11-91: a done is refused as needs-human, and the ticket left alone, for a parent with open sub-issues and a planning run", async () => {
  const parent = doneTracker();
  const made = setup({ max: 1, keys: ["NBF-1"], tickets: { workingState: "In Progress" }, source: parent.tracker });
  await made.pool.tick();
  withOpenChildren(made, ["NBF-2", "NBF-3"]);
  await finishRunning(made, { kind: "done", reason: "all verified", evidence: ["e"] }, { spent: true });
  assert.deepEqual(parent.calls, [], "the children complete it, not its own done");
  assert.equal(made.entry("NBF-1").outcome?.kind, "needs-human");
  assert.match((made.entry("NBF-1").outcome as ReasonedOutcome).reason, /NBF-1 has open sub-issues \(NBF-2, NBF-3\), which complete it, not its own done: all verified/);

  const planning = doneTracker();
  const plan = setup({ max: 1, keys: ["NBF-1"], tickets: PLANNER, source: planning.tracker, planFirst: ["NBF-1"] });
  await finishRunning(plan, { kind: "done", reason: "verified", evidence: ["e"] }, { spent: true });
  assert.deepEqual(planning.calls, [], "a planning run completes no ticket");
  assert.match((plan.entry("NBF-1").outcome as ReasonedOutcome).reason, /planning run, which completes no ticket/);
});

test("A11-91: a done that the tracker cannot complete hands the run to a person with the worker's reason and the tracker's, and the ticket is left where it is", async () => {
  const noState = doneTracker();
  noState.control.note = "NBF-1's team has no completed state, so it stays in In Progress";
  const { entry } = await doneRun({ kind: "done", reason: "verified", evidence: ["e"] }, noState);
  await settled();
  assert.equal(entry("NBF-1").outcome?.kind, "needs-human");
  assert.equal(noState.current.get("NBF-1"), "In Progress", "the ticket is untouched");
  assert.match((entry("NBF-1").outcome as ReasonedOutcome).reason, /NBF-1 was not completed \(NBF-1's team has no completed state.*\): verified/);

  const refused = doneTracker();
  refused.control.refuse = "Linear did not move NBF-1 to Done";
  const again = await doneRun({ kind: "done", reason: "verified", evidence: ["e"] }, refused);
  await settled();
  assert.equal(again.entry("NBF-1").outcome?.kind, "needs-human");
  assert.match((again.entry("NBF-1").outcome as ReasonedOutcome).reason, /could not be completed \(Linear did not move NBF-1 to Done\): verified/);
  assert.equal(refused.current.get("NBF-1"), "In Progress");
  assert.equal(runStatus(again.entry("NBF-1")), "needs-you", "a person answers it");
});

test("A11-91: a done that another tick sees while the tracker is still completing it completes once", async () => {
  const made = doneTracker();
  const held: PromiseWithResolvers<void> = Promise.withResolvers();
  made.control.hold = held.promise;
  const { pool, entry } = await doneRun({ kind: "done", reason: "verified", evidence: ["e"] }, made);
  await pool.tick();
  await pool.tick();
  assert.equal(made.calls.length, 1, "the second tick does not complete it again");
  held.resolve();
  await settled();
  assert.equal(entry("NBF-1").outcome?.kind, "done");
  assert.equal(made.calls.length, 1);
});

test("A11-91: a worker's proposed edit is recorded on its outcome with the ticket's text as the tracker holds it, and the ticket is not changed", async () => {
  const made = doneTracker("Wrong title");
  const edit = { title: "Right title", why: "the ticket names the wrong thing" };
  const { entry } = await doneRun({ kind: "checked", reason: "nothing to change", edit }, made);
  await settled();
  assert.deepEqual(entry("NBF-1").outcome, { kind: "checked", reason: "nothing to change", edit: { ...edit, base: { title: "Wrong title", description: "Old description" } } });
  assert.deepEqual(made.calls, [], "the ticket is not written: only a person's Apply does that");
});
