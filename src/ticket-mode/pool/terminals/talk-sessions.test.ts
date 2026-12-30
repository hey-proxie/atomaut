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
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { present } from "../../../lib/present.ts";
import type { TicketSource } from "../../../plugins/contracts/tracker.types.ts";
import type { PullState } from "../../../plugins/contracts/tracker-records.types.ts";
import { pullLabel } from "../../board-view/pull-label.ts";
import { rebaseNote } from "../../board-view/pull-status-and-notes/stack-notes.ts";
import { runStatus } from "../../board-view/pull-status-and-notes/status-and-holds.ts";
import { reasonOf } from "../../board-view/run-reason.ts";
import { talk } from "../../queue/person-actions/talk.ts";
import { recordStackBase } from "../../queue/queue-transitions.ts";
import { REVIEWER_LOGIN } from "../../reviewer-port/reviewer-port.ts";
import { herdrName } from "../pool.ts";

/** The question a run that a person must answer is reserved to a person with, as the board words it. */
const EM_DASH = "\u{2014}";
const RESERVED_QUESTION = `reserved to the person ${EM_DASH} which colour?`;
import { STALE_OUTCOME_FILE } from "../../worker-files/worker-files.ts";
import { parkedOnQuestion } from "../fixtures/plan-and-ci-fixture.test.support.ts";
import { readyRun } from "../fixtures/pull-and-reviewer-fixture.test.support.ts";
import { feedbackPull, ghFor } from "../fixtures/pull-and-reviewer-fixture/described-pulls.test.support.ts";
import { FINISHED_WATCHED, PULL, stackedRunOverStandIn } from "../fixtures/pull-and-reviewer-fixture/stacked-repositories.test.support.ts";
import { agentIs, startedRun } from "../fixtures/run-setup-fixture.test.support.ts";
import { source } from "../fixtures/run-setup-fixture/default-tracker.test.support.ts";
import { approvedPr } from "../fixtures/run-setup-fixture/pull-urls.test.support.ts";
import { draftOfNbf1, endWith } from "../fixtures/tracker-and-writer-fixture.test.support.ts";
import { approvalAt, reviewOn } from "../fixtures/tracker-and-writer-fixture/review-records.test.support.ts";

test("a person who talks to a finished draft's run resumes its own session, told a person is here", async () => {
  const { pool, fakeHerdr, entry, dir } = await draftOfNbf1();
  assert.equal(entry("NBF-1").phase, "finished");
  pool.talk("NBF-1");
  assert.equal(entry("NBF-1").talk, true);
  await pool.tick();
  const start = present(fakeHerdr.calls.find((arguments_) => arguments_.includes("start")), "the herdr call starting the talk run");
  const tail = start.slice(start.indexOf("--") + 1);
  assert.match(tail[0], /^A person has opened this session to talk to you\./);
  assert.deepEqual(tail.slice(tail.indexOf("--resume"), tail.indexOf("--resume") + 2), ["--resume", "session-t-nbf-1"]);
  assert.equal(entry("NBF-1").phase, "running");
  assert.ok(entry("NBF-1").workspace !== undefined, "its terminal is open");
  assert.equal(existsSync(join(dir, "outcome.json")), true, "the outcome it ended on stays where it is");
  assert.equal(existsSync(join(dir, STALE_OUTCOME_FILE)), true, "and is marked stale, so the stop hook asks for a new one");
  assert.equal(fakeHerdr.calls.filter((arguments_) => arguments_.includes("create")).length, 1);
});

test("a talk session that ends on a new outcome ends the run as any run ends", async () => {
  const { pool, status, entry, dir } = await draftOfNbf1();
  pool.talk("NBF-1");
  await pool.tick();
  await agentIs({ pool, status }, herdrName("NBF-1"), "working");
  await endWith({ pool, status }, { dir: dir, name: herdrName("NBF-1"), outcome: { kind: "draft-pr", prs: [approvedPr] } });
  assert.equal(entry("NBF-1").phase, "finished");
  assert.equal(entry("NBF-1").outcome?.kind, "draft-pr");
  assert.equal(entry("NBF-1").talk, undefined, "the finished run is no longer a talk session");
  assert.equal(entry("NBF-1").review, undefined, "the pull requests it kept linked meanwhile do not make it a review round");
});

test("a run with no saved session cannot be talked to, and is left as it was", async () => {
  const { pool, entry } = await draftOfNbf1({ transcript: false });
  assert.throws(() => pool.talk("NBF-1"), /no saved session to resume/);
  assert.equal(entry("NBF-1").talk, undefined);
  assert.equal(entry("NBF-1").outcome?.kind, "draft-pr");
});

test("a talk session that cannot start puts the finished run back on the board as it was", async () => {
  const { pool, fakeHerdr, entry } = await draftOfNbf1();
  pool.talk("NBF-1");
  fakeHerdr.refused.add("start");
  await pool.tick();
  assert.equal(entry("NBF-1").phase, "finished");
  assert.equal(entry("NBF-1").outcome?.kind, "draft-pr");
  assert.equal(entry("NBF-1").talk, undefined);
});

test("a run is talked to only once it is finished, and not while its terminal is already open", async () => {
  const { pool, store, entry } = await draftOfNbf1();
  const queued = store.get();
  assert.equal(talk(queued, "NBF-9", 5), queued, "no such run");
  pool.talk("NBF-1");
  const talking = store.get();
  assert.equal(talk(talking, "NBF-1", 6), talking, "a run that is not finished");
  assert.equal(entry("NBF-1").phase, "queued");
});

test("a talk session whose agent waits for the person keeps the draft's pull requests linked, and a second press changes nothing", async () => {
  const { pool, status, entry, dir } = await draftOfNbf1();
  pool.talk("NBF-1");
  pool.talk("NBF-1");
  assert.equal(entry("NBF-1").phase, "queued", "the second press is not an error");
  await pool.tick();
  await endWith({ pool, status }, { dir: dir, name: herdrName("NBF-1"), outcome: { kind: "needs-human", reason: "waiting for the person in the terminal" } });
  assert.equal(entry("NBF-1").outcome?.kind, "needs-human");
  assert.ok(entry("NBF-1").workspace !== undefined, "parked: its terminal stays open for the person");
  assert.deepEqual(entry("NBF-1").review?.map((pr) => pr.url), [approvedPr.url], "the draft stays linked");
});

test("a queued talk session taken off the board puts the finished run back, and a failed start takes its stale mark off", async () => {
  const { pool, fakeHerdr, entry, dir } = await draftOfNbf1();
  pool.talk("NBF-1");
  await pool.remove("NBF-1");
  assert.equal(entry("NBF-1").phase, "finished");
  assert.equal(entry("NBF-1").outcome?.kind, "draft-pr");
  pool.talk("NBF-1");
  fakeHerdr.refused.add("start");
  await pool.tick();
  assert.equal(existsSync(join(dir, "outcome.json")), true, "the outcome file was never moved");
  assert.equal(existsSync(join(dir, STALE_OUTCOME_FILE)), false, "and the run is back on the board as it was, with no stale mark");
});

test("a worker's brief has it do a design check on a machine with tickets.designTools, and decline it otherwise", async () => {
  const declined = await startedRun();
  assert.match(readFileSync(join(declined.dir, "brief.md"), "utf8"), /decline it with "unattended worker, no design tool access"/);
  const allowed = await startedRun({ tickets: { designTools: true } });
  const brief = readFileSync(join(allowed.dir, "brief.md"), "utf8");
  assert.match(brief, /If a design gate asks for a design check, do it/);
  assert.doesNotMatch(brief, /no design tool access/);
});

/** A tracker whose one pull request of NBF-1 is in `pull.state`, which a test moves as the pull request does; `completed` is each ticket the board completed. */
function movingTracker() {
  const pull = { state: "open" as PullState };
  const completed: [string, string][] = [];
  const tracker: TicketSource = { ...source,
    stateTypes: async (keys) => new Map(keys.map((key) => [key, "started"])),
    pullStates: async () => new Map([["NBF-1", { [approvedPr.url]: pull.state }]]),
    complete: async (key, comment) => { completed.push([key, comment]); return null; } };
  return { tracker, pull, completed };
}

test("A11-153 done-when: a needs-human run goes from Needs you to Answered to Completed as its pull request is pushed to and merged, with no hand step", async () => {
  const pulls: Record<number, unknown> = { 1: feedbackPull({ head: "h1" }) };
  const { tracker, pull, completed } = movingTracker();
  const { pool, entry } = await parkedOnQuestion(ghFor(pulls), tracker);
  assert.deepEqual(entry("NBF-1").outcomeHeads, { [approvedPr.url]: "h1" }, "the head the pull request was at when the run ended is recorded by the end of the run");
  await pool.watchFeedback();
  await pool.refreshTracker();
  assert.deepEqual([runStatus(entry("NBF-1")), reasonOf(entry("NBF-1")).line], ["needs-you", RESERVED_QUESTION], "nothing has answered it: a watch of an unchanged pull request changes nothing");
  pulls[1] = feedbackPull({ head: "h2" });
  await pool.watchFeedback();
  assert.deepEqual(entry("NBF-1").pullHeads, { [approvedPr.url]: { head: "h2", approved: false, review: "none", red: [], pending: [] } }, "the heads carry what the read said of readiness (A11-179)");
  assert.deepEqual([runStatus(entry("NBF-1")), reasonOf(entry("NBF-1"))], ["awaiting-review", { line: "Answered: awaiting review", question: RESERVED_QUESTION }]);
  assert.equal(completed.length, 0, "answered is not merged: the ticket is left open");
  pull.state = "merged";
  await pool.refreshTracker();
  assert.deepEqual([runStatus(entry("NBF-1")), entry("NBF-1").closedByBoard], ["completed", true]);
  assert.deepEqual(completed.map(([key]) => key), ["NBF-1"], "and its ticket was moved to done, once");
});

test("A11-153: a needs-human run whose pull request a reviewer approved at its head reads Approved, and a push after that approval reads Answered", async () => {
  const pulls: Record<number, unknown> = { 1: feedbackPull({ head: "h1" }) };
  const { pool, entry } = await parkedOnQuestion(ghFor(pulls));
  pulls[1] = feedbackPull({ head: "h1", reviews: [approvalAt("h1")] });
  await pool.watchFeedback();
  assert.deepEqual([runStatus(entry("NBF-1")), reasonOf(entry("NBF-1")).line], ["awaiting-review", "Approved"]);
  pulls[1] = feedbackPull({ head: "h2", reviews: [approvalAt("h1")] });
  await pool.watchFeedback();
  assert.deepEqual([runStatus(entry("NBF-1")), reasonOf(entry("NBF-1")).line], ["awaiting-review", "Answered: awaiting review"], "an approval of an earlier head is no approval of this one");
});

test("A11-258: a needs-human run records the pull requests it ended with changes requested, and reads cleared once the review is dismissed and the pull request is mergeable, then completes on the merge", async () => {
  const changesRequested = feedbackPull({ head: "h1", reviews: [reviewOn(REVIEWER_LOGIN, "CHANGES_REQUESTED", "h1")] });
  const pulls: Record<number, unknown> = { 1: changesRequested };
  const { tracker, pull, completed } = movingTracker();
  const { pool, entry } = await parkedOnQuestion(ghFor(pulls), tracker);
  assert.deepEqual([entry("NBF-1").outcomeBlocks, entry("NBF-1").outcomeHeads], [{ [approvedPr.url]: "h1" }, { [approvedPr.url]: "h1" }], "the end of the run read the requested changes, and the head they were at");
  await pool.watchFeedback();
  assert.deepEqual([runStatus(entry("NBF-1")), reasonOf(entry("NBF-1")).line], ["needs-you", RESERVED_QUESTION], "still blocked: nothing is cleared");
  pulls[1] = feedbackPull({ head: "h1", mergeable: "UNKNOWN", mergeStateStatus: "UNKNOWN" });
  await pool.watchFeedback();
  assert.equal(runStatus(entry("NBF-1")), "needs-you", "dismissed, but GitHub still computes whether it merges");
  pulls[1] = feedbackPull({ head: "h1" });
  await pool.watchFeedback();
  assert.deepEqual(reasonOf(entry("NBF-1")), { line: `the blocker cleared: the requested changes on ${pullLabel(approvedPr.url)} were lifted`, question: RESERVED_QUESTION });
  assert.equal(runStatus(entry("NBF-1")), "awaiting-review");
  assert.deepEqual([entry("NBF-1").workspace, completed.length], ["w2", 0], "the run stays parked, and lifting a review merges nothing");
  assert.equal(entry("NBF-1").pullHeads?.[approvedPr.url]?.mergeable, true, "the watch records mergeable for the run that was blocked");
  pull.state = "merged";
  await pool.refreshTracker();
  assert.deepEqual([runStatus(entry("NBF-1")), entry("NBF-1").closedByBoard], ["completed", true], "the merge then releases and completes it");
});

test("A11-258: a needs-human run whose open pull request was not blocked at its end stays Needs you with no review and mergeable", async () => {
  const pulls: Record<number, unknown> = { 1: feedbackPull({ head: "h1" }) };
  const { pool, entry } = await parkedOnQuestion(ghFor(pulls));
  assert.equal(entry("NBF-1").outcomeBlocks, undefined, "nothing was blocked at its end");
  await pool.watchFeedback();
  assert.deepEqual([runStatus(entry("NBF-1")), reasonOf(entry("NBF-1")).line], ["needs-you", RESERVED_QUESTION]);
  assert.equal(entry("NBF-1").pullHeads?.[approvedPr.url]?.mergeable, undefined, "mergeable is recorded only for a run that was blocked: GitHub recomputes it whenever a base moves, and nothing else reads it");
});

test("A11-153: a run stored before heads were recorded, or whose end could not read its pull request, takes its first watch as the head it ended at", async () => {
  const pulls: Record<number, unknown> = { 1: feedbackPull({ head: "h1" }) };
  const { pool, entry, store } = await parkedOnQuestion(ghFor(pulls));
  store.set({ ...store.get(), entries: store.get().entries.map(({ outcomeHeads: _recorded, ...rest }) => rest) });
  await pool.watchFeedback();
  assert.deepEqual(entry("NBF-1").outcomeHeads, { [approvedPr.url]: "h1" });
  pulls[1] = feedbackPull({ head: "h2" });
  await pool.watchFeedback();
  assert.deepEqual(entry("NBF-1").outcomeHeads, { [approvedPr.url]: "h1" }, "a later head is not taken for the one it ended at");
  assert.equal(runStatus(entry("NBF-1")), "awaiting-review");
});

test("A11-153: a conflict a stacked run records with its blocker's branch clears once its pull request is mergeable, and not while GitHub is still computing", async () => {
  const stackBase = { key: "NBF-0", repo: approvedPr.repo, branch: "nbf-0", sha: "a".repeat(40), conflict: { head: "b".repeat(40), files: ["src/install/doctor.ts"] } };
  const pulls: Record<number, unknown> = { 1: feedbackPull({ mergeable: "UNKNOWN", mergeStateStatus: "UNKNOWN" }) };
  const { pool, entry, store } = await parkedOnQuestion(ghFor(pulls));
  store.set(recordStackBase(store.get(), "NBF-1", stackBase));
  assert.equal(rebaseNote(entry("NBF-1")), "Resolving a conflict with NBF-0 in doctor.ts");
  await pool.watchFeedback();
  assert.equal(rebaseNote(entry("NBF-1")), "Resolving a conflict with NBF-0 in doctor.ts", "UNKNOWN is not mergeable yet: the note stays");
  pulls[1] = feedbackPull({ mergeable: "MERGEABLE", mergeStateStatus: "CLEAN" });
  await pool.watchFeedback();
  assert.equal(rebaseNote(entry("NBF-1")), null, "the pull request is mergeable: the conflict is gone");
  assert.deepEqual(entry("NBF-1").stackBase, { key: "NBF-0", repo: approvedPr.repo, branch: "nbf-0", sha: "b".repeat(40) }, "branched from the head that conflicted, so it is not merged again");
});

test("A11-153: a merge atomaut pushes to a finished run's branch moves its outcome head with it, so the push is not read as an answer", async () => {
  const { pool, entry, repo, setRun, moveBlocker } = stackedRunOverStandIn();
  const own = repo.head();
  setRun({ ...FINISHED_WATCHED, outcome: { kind: "needs-human", reason: "which colour?" }, review: [PULL], outcomeHeads: { [PULL.url]: own } });
  moveBlocker("blocker.txt", "one\ntwo\n");
  await pool.rebaseStacked();
  const merged = repo.head();
  assert.notEqual(merged, own);
  assert.deepEqual(entry("NBF-2").outcomeHeads, { [PULL.url]: merged });
  setRun({ pullHeads: { [PULL.url]: { head: merged, approved: false } } });
  assert.equal(runStatus(entry("NBF-2")), "needs-you", "its pull request is at the merge atomaut made, which answers nothing");
});

test("A11-153: the end of a run reads its pull requests' heads only for a draft or ready pull request and for a run that asks, and a review round that ends reviewed reads none", async () => {
  const gh = ghFor({ 1: feedbackPull({ head: "h1" }) });
  const { entry } = await readyRun(gh);
  const reads = gh.host.calls.filter((call) => call.startsWith("readPullFeedback")).length;
  assert.equal(reads, 1, "the draft's end read it once; the reviewed end of the round after it read nothing");
  assert.equal(entry("NBF-1").outcomeHeads, undefined, "and a reviewed run records no heads");
});
