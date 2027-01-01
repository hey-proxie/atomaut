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
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";

import { withoutKeys } from "../../../lib/values/without-keys.ts";
import type { TicketSource } from "../../../plugins/contracts/tracker.types.ts";
import type { PullState } from "../../../plugins/contracts/tracker-records.types.ts";
import { saveChecks } from "../../after-merge/store.ts";
import { runStatus } from "../../board-view/pull-status-and-notes/status-and-holds.ts";
import { reasonOf } from "../../board-view/run-reason.ts";
import { isParked } from "../../board-view/waits/crashed-blockers.ts";
import { enqueue, type Outcome } from "../../queue/queue-entries-and-outcomes.ts";
import { talkRound } from "../../queue/queue-entries-and-outcomes/resumed-rounds.ts";
import { finish, markResumed, park } from "../../queue/queue-transitions.ts";
import { emptyQueue } from "../../queue-store/queue.ts";
import { finishRunning, mergedWith, STEP_2_PR, stepsTracker } from "../fixtures/plan-and-ci-fixture.test.support.ts";
import { answerNbf3, batchToTalkTo, batchWithQuestions } from "../fixtures/plan-and-ci-fixture/batch-with-questions.test.support.ts";
import { agentIs, captureStderr, endedOn, settled, setup } from "../fixtures/run-setup-fixture.test.support.ts";
import { completing, MERGED_PR } from "../fixtures/run-setup-fixture/completing-run.test.support.ts";
import type { PostedComment } from "../fixtures/run-setup-fixture/completing-run.test.support.types.ts";
import { ticket } from "../fixtures/run-setup-fixture/default-tracker.test.support.ts";
import { BATCH, BATCH_PLANNER, put } from "../fixtures/run-setup-fixture/planner-settings.test.support.ts";
import { approvedPr } from "../fixtures/run-setup-fixture/pull-urls.test.support.ts";
import { draftOfNbf1, endWith } from "../fixtures/tracker-and-writer-fixture.test.support.ts";
import { doneTracker } from "../fixtures/tracker-and-writer-fixture/state-tracker.test.support.ts";
import { herdrName, ticketDirectory } from "../pool.ts";
import type { ReasonedOutcome } from "../reviewers/reviewer-starts-and-verdicts.types.ts";
import type { Clock, WhileRunning } from "./talk-and-after-merge.types.ts";

/**
 * Talk to the planner `plannerToTalkTo` made, run `whileRunning` once its session runs, then have its agent wait for the person in the terminal, as the Talk prompt tells it to.
 * @param made the planner's setup, from `plannerToTalkTo`
 * @param whileRunning the check run once its session runs
 */
async function talkUntilWaiting(made: Awaited<ReturnType<typeof plannerToTalkTo>>, whileRunning: WhileRunning = () => {}) {
  made.pool.talk("NBF-1");
  await made.pool.tick();
  whileRunning();
  await endWith(made, { dir: ticketDirectory(made.settings, "NBF-1"), name: herdrName("NBF-1"), outcome: { kind: "needs-human", reason: "waiting for the person in the terminal" } });
}

/** A planner whose question parked it, its pane then closed by the person, with its saved session on disk: a run Talk can open. */
async function plannerToTalkTo() {
  const made = await endedOn({ kind: "needs-human", reason: "which colour?" }, { max: 1, keys: ["NBF-1"], tickets: BATCH_PLANNER, options: { planFirst: ["NBF-1"] } });
  assert.equal(runStatus(made.entry("NBF-1")), "needs-you", "waiting for a person, before Talk");
  await made.pool.close("NBF-1");
  made.status.delete(herdrName("NBF-1"));
  mkdirSync(join(made.root, "transcripts", "-Users-me-work"), { recursive: true });
  writeFileSync(join(made.root, "transcripts", "-Users-me-work", "session-t-nbf-1.jsonl"), "{}\n");
  made.store.set({ ...made.store.get(), entries: made.store.get().entries.map((entry) => ({ ...entry, session: "session-t-nbf-1" })) });
  return made;
}

test("a talk session shows talking, never planning, while it runs and while it waits for the person", async () => {
  const made = await plannerToTalkTo();
  const { entry } = made;
  await talkUntilWaiting(made, () => assert.deepEqual([entry("NBF-1").phase, entry("NBF-1").plan !== undefined, runStatus(entry("NBF-1"))], ["running", true, "talking"], "it carries its planning run's plan, and still says Talking"));
  assert.deepEqual([entry("NBF-1").phase, isParked(entry("NBF-1")), runStatus(entry("NBF-1"))], ["finished", true, "talking"], "waiting for the person in the terminal, it is still Talking");
});

test("closing the pane of a talk session that waits for the person ends the session: the run needs the person again, as before", async () => {
  const made = await plannerToTalkTo();
  const { pool, entry } = made;
  await talkUntilWaiting(made);
  await pool.close("NBF-1");
  assert.deepEqual([entry("NBF-1").phase, entry("NBF-1").talk, entry("NBF-1").workspace], ["finished", undefined, undefined], "closing the pane ends the talk session");
  assert.equal(runStatus(entry("NBF-1")), "needs-you");
});

test("a talk session that waited for the person and then ends on a pull request is that run again, not a review round", async () => {
  const { pool, status, entry, dir } = await draftOfNbf1();
  pool.talk("NBF-1");
  await pool.tick();
  await endWith({ pool, status }, { dir: dir, name: herdrName("NBF-1"), outcome: { kind: "needs-human", reason: "waiting for the person in the terminal" } });
  assert.deepEqual([entry("NBF-1").talk, isParked(entry("NBF-1"))], [true, true], "it waits, still a talk session");
  await agentIs({ pool, status }, herdrName("NBF-1"), "working");
  assert.equal(entry("NBF-1").phase, "running", "the person answered");
  await endWith({ pool, status }, { dir: dir, name: herdrName("NBF-1"), outcome: { kind: "draft-pr", prs: [approvedPr] } });
  assert.deepEqual([entry("NBF-1").phase, entry("NBF-1").outcome?.kind, entry("NBF-1").talk, entry("NBF-1").review], ["finished", "draft-pr", undefined, undefined]);
});

test("a parked talk session keeps the run it replaced, so ending again on a pull request still tells a borrowed list from a review round's own", () => {
  const first = enqueue(emptyQueue(1), [ticket("NBF-1")], { choice: { model: "sonnet", effort: "high" }, now: 0 }).entries[0];
  const round = { ...first, phase: "finished" as const, review: [approvedPr], outcome: { kind: "reviewed", prs: [approvedPr] } as Outcome };
  const talking = { ...talkRound(round, 5), phase: "running" as const, workspace: "w1", pane: "w1:p1" };
  const waiting = park({ ...emptyQueue(1), entries: [talking] }, "NBF-1", { outcome: { kind: "needs-human", reason: "waiting for the person in the terminal" }, now: 9 });
  assert.deepEqual([waiting.entries[0].talk, waiting.entries[0].talkFrom?.review], [true, [approvedPr]], "it waits, still a talk session, with the run it replaced");
  const ended = finish(markResumed(waiting, "NBF-1"), "NBF-1", { outcome: { kind: "ready-pr", prs: [approvedPr] }, now: 10 });
  assert.deepEqual([ended.entries[0].talk, ended.entries[0].review], [undefined, [approvedPr]], "the round's own list is kept");
});

test("Talk on a batch starts every ticket's session in the one pane even when a ticket of it waits on another", async () => {
  const { pool, fakeHerdr, entry, relations } = await batchToTalkTo();
  relations.set("NBF-4", ["NBF-3"]);
  fakeHerdr.calls.length = 0;
  pool.talk("NBF-3");
  await pool.tick();
  assert.equal(fakeHerdr.calls.filter((arguments_) => arguments_.includes("create") && arguments_.includes(herdrName(BATCH))).length, 1, "one pane");
  assert.deepEqual(["NBF-3", "NBF-4"].map((key) => [entry(key).phase, entry(key).workspace]), [["running", "w3"], ["running", "w3"]], "both on it, though NBF-4 waits on NBF-3");
});

test("a folder in the plan folder that is no ticket of the board is not part of the batch an order may name", async () => {
  const made = await batchWithQuestions();
  const { entry, relations, plan } = made;
  put(join(plan, "notes", "scratch.md"), "# scratch\n");
  await answerNbf3(made, { "NBF-3": { repo: "nbl-ui-netbox", after: ["notes"] }, notes: { repo: null, after: [] } });
  assert.deepEqual([...relations], [["NBF-2", ["NBF-1"]]], "the order named a ticket the board does not have, so none of it was recorded");
  assert.deepEqual([entry("NBF-3").phase, entry("NBF-3").plannedRepo], ["running", undefined], "the plan itself still stands, and the ticket started with it");
});


const REVIEWED_PR = "https://github.com/a11ign/agent-org/pull/1804";

/**
 * NBF-1's review round, running over the pull request `states` says (the object is read on every ask, so a test moves a pull request by writing to it), with the first round's `partial`
 * declaration kept, as a round keeps it. Its worker then writes `outcome`, with the run's one send-back of a refused outcome spent first when `spent` (A11-489). The tracker holds NBF-1 In Progress and completes it, recording each call.
 */
async function reviewRoundDone(states: Record<string, PullState>, { partial = "a live check the chairman runs after merge", spent = false } = {}) {
  const made = doneTracker();
  const tracker: TicketSource = { ...made.tracker, pullStates: async () => new Map([["NBF-1", states]]),
    stateTypes: async (keys) => new Map(keys.map((key) => [key, made.current.get(key) === "Done" ? "completed" : "started"])) };
  const run = setup({ max: 1, keys: ["NBF-1"], tickets: { workingState: "In Progress" }, source: tracker });
  await run.pool.tick();
  const queue = run.store.get();
  run.store.set({ ...queue, entries: queue.entries.map((entry) => ({ ...entry, review: [{ repo: "agent-org", url: REVIEWED_PR }], partial })) });
  await finishRunning(run, WORKER_DONE, { spent });
  return { ...made, run };
}

const WORKER_DONE = { kind: "done", reason: "PR #1804 is merged", evidence: ["gh pr view 1804: MERGED"] };

test("A11-173: a review round's done on merged pull requests completes the ticket and the run reads Completed", async () => {
  const { run, calls } = await reviewRoundDone({ [REVIEWED_PR]: "merged" });
  const entry = run.entry("NBF-1");
  assert.deepEqual(calls.map(({ op, args }) => [op, args[0]]), [["complete", "NBF-1"]], "the ticket was completed through the tracker, once");
  assert.deepEqual([entry.outcome?.kind, entry.partial, runStatus(entry), entry.pullStates], ["done", undefined, "completed", { [REVIEWED_PR]: "merged" }], "an earlier round's partial is cleared, and the run reads Completed (A11-150)");
  assert.equal(reasonOf(entry).line, "completed: a11ign/agent-org #1804 merged", "and the card says what completed it, with the worker's words one click away");
  assert.equal(reasonOf(entry).question, WORKER_DONE.reason);
});

test("A11-173: a review round's done with a pull request still open is recorded as reviewed, and the ticket completes when it merges", async () => {
  const states: Record<string, PullState> = { [REVIEWED_PR]: "open" };
  const { run, calls } = await reviewRoundDone(states);
  const entry = run.entry("NBF-1");
  assert.deepEqual(calls, [], "nothing is completed while the pull request is open");
  assert.deepEqual([entry.outcome?.kind, entry.partial, runStatus(entry)], ["reviewed", undefined, "awaiting-review"], "the round's ordinary result, with the declaration the worker's done took back");
  states[REVIEWED_PR] = "merged";
  await run.pool.refreshTracker();
  assert.deepEqual(calls.map(({ op, args }) => [op, args[0]]), [["complete", "NBF-1"]], "it completes on the merge, through the board's own completion");
  assert.equal(runStatus(run.entry("NBF-1")), "completed");
});

test("A11-173: a review round's done whose pull requests were all closed unmerged hands the run to a person and completes nothing", async () => {
  const { run, calls } = await reviewRoundDone({ [REVIEWED_PR]: "closed" });
  assert.deepEqual(calls, []);
  assert.equal(run.entry("NBF-1").outcome?.kind, "needs-human");
  assert.match((run.entry("NBF-1").outcome as ReasonedOutcome).reason, /pull requests were closed without merging: PR #1804 is merged/);
});

test("A11-173: a review round's done on a plan step with steps after it is refused: nothing is completed and the partial stays", async () => {
  const { run, calls } = await reviewRoundDone({ [REVIEWED_PR]: "merged" }, { partial: "step 1 of 3: the rest", spent: true });
  assert.deepEqual(calls, [], "the later steps are still to do");
  assert.equal(run.entry("NBF-1").outcome?.kind, "needs-human");
  assert.match((run.entry("NBF-1").outcome as ReasonedOutcome).reason, /done in a review round of step 1 of 3, which leaves the steps after it to do: PR #1804 is merged/);
  assert.equal(run.entry("NBF-1").partial, "step 1 of 3: the rest");
  const last = await reviewRoundDone({ [REVIEWED_PR]: "merged" }, { partial: "step 3 of 3" });
  assert.equal(last.calls.length, 1, "the last step's done completes the ticket");
});

test("HEY-140: a review round's done on a pass of a repeating step is refused: no pass ends the step, so nothing is completed", async () => {
  const partial = "pass 2 of step 3 (repeats): the loop goes on";
  const { run, calls } = await reviewRoundDone({ [REVIEWED_PR]: "merged" }, { partial, spent: true });
  assert.deepEqual(calls, []);
  assert.equal(run.entry("NBF-1").outcome?.kind, "needs-human");
  assert.match((run.entry("NBF-1").outcome as ReasonedOutcome).reason, /done in a review round of repeating step 3, which no pass ends: PR #1804 is merged/);
  assert.equal(run.entry("NBF-1").partial, partial);
});

test("A11-173: a review round's done from a tracker that cannot read pull request states keeps the ticket open: the round is reviewed", async () => {
  const made = doneTracker();
  const tracker = withoutKeys(made.tracker, "pullStates");
  const run = setup({ max: 1, keys: ["NBF-1"], tickets: { workingState: "In Progress" }, source: tracker });
  await run.pool.tick();
  const queue = run.store.get();
  run.store.set({ ...queue, entries: queue.entries.map((entry) => ({ ...entry, review: [{ repo: "agent-org", url: REVIEWED_PR }] })) });
  await finishRunning(run, WORKER_DONE);
  assert.deepEqual([made.calls, run.entry("NBF-1").outcome?.kind], [[], "reviewed"]);
});

test("A11-173: two pull requests in two repositories that both say Refs, with no partial, complete the ticket once both have merged, not after the first", async () => {
  const [AGENT_ORG, PLUGIN] = ["https://github.com/a11ign/agent-org/pull/1815", "https://github.com/a11ign/plugin/pull/9"];
  const pulls: Record<string, PullState> = { [AGENT_ORG]: "merged", [PLUGIN]: "open" };
  const comments: PostedComment[] = [];
  const { pool, calls, entry } = completing({ kind: "ready-pr", prs: [{ repo: "agent-org", url: AGENT_ORG }, { repo: "plugin", url: PLUGIN }] }, { pulls, comments });
  await pool.refreshTracker();
  assert.deepEqual([calls.length, runStatus(entry())], [0, "awaiting-review"], "the first has merged and the second has not: the ticket is not completed on the first merge");
  pulls[PLUGIN] = "merged";
  await pool.refreshTracker();
  assert.equal(calls.length, 1, "both merged: completed once");
  assert.ok(calls[0][1].includes(AGENT_ORG) && calls[0][1].includes(PLUGIN), "naming both pull requests");
  assert.deepEqual([runStatus(entry()), reasonOf(entry()).line], ["completed", "completed: a11ign/agent-org #1815, a11ign/plugin #9 merged"], "the card says what completed it");
});

const WITH_CHECKS = "## Done-when\n\n### Before merge\n\n- the test passes\n\n### After merge (who runs it)\n\n- The laptop run shows 3 of 3 captures. The chairman, after merge, with `pnpm run laptop`.\n";

test("A11-173: a merged run whose ticket has After-merge lines completes, posts them once as a comment and records them, on Closes and on Refs", async () => {
  const lines = [{ line: "The laptop run shows 3 of 3 captures. The chairman, after merge, with `pnpm run laptop`.", owner: "The chairman" }];
  const body = "After-merge checks for NBF-1, now that netboxlabs/nbl-ui-platform-libs #801 merged:\n- The laptop run shows 3 of 3 captures. The chairman, after merge, with `pnpm run laptop`. (The chairman)";
  const refs = { comments: [] as PostedComment[] };
  const refsRun = completing({ kind: "ready-pr", prs: [{ repo: "r", url: MERGED_PR }] }, { description: WITH_CHECKS, ...refs });
  await refsRun.pool.refreshTracker();
  assert.equal(refsRun.calls.length, 1, "the ticket was completed by the board");
  assert.deepEqual(refs.comments, [{ key: "NBF-1", body }], "the lines are posted as one comment");
  assert.deepEqual([refsRun.entry().afterMerge, runStatus(refsRun.entry()), reasonOf(refsRun.entry()).line], [lines, "completed", "completed: netboxlabs/nbl-ui-platform-libs #801 merged; 1 after-merge check listed"], "recorded on the run, which reads Completed and not Needs you");
  await refsRun.pool.refreshTracker();
  assert.equal(refs.comments.length, 1, "posted once, not at the next refresh");
  const closes = { comments: [] as PostedComment[] };
  const closesRun = completing({ kind: "ready-pr", prs: [{ repo: "r", url: MERGED_PR }] }, { description: WITH_CHECKS, state: "completed", ...closes });
  await closesRun.pool.refreshTracker();
  assert.deepEqual([closesRun.calls.length, closes.comments, closesRun.entry().afterMerge], [0, [{ key: "NBF-1", body }], lines]);
});

test("A11-173: After-merge lines are left unlisted for a ticket with none, a partial run and an open pull request; a tracker that cannot comment still has them on the board, saying so", async () => {
  const none = { comments: [] as PostedComment[] };
  await completing({ kind: "ready-pr", prs: [{ repo: "r", url: MERGED_PR }] }, { description: "## Done-when\n\n### After merge (who runs it)\n\n* None.\n", ...none }).pool.refreshTracker();
  const partial = { comments: [] as PostedComment[] };
  await completing({ kind: "ready-pr", prs: [{ repo: "r", url: MERGED_PR }], partial: "the settings page" }, { description: WITH_CHECKS, ...partial }).pool.refreshTracker();
  const open = { comments: [] as PostedComment[] };
  await completing({ kind: "ready-pr", prs: [{ repo: "r", url: MERGED_PR }] }, { description: WITH_CHECKS, pull: "open", ...open }).pool.refreshTracker();
  assert.deepEqual([none.comments, partial.comments, open.comments], [[], [], []]);
  const uncommentable = completing({ kind: "ready-pr", prs: [{ repo: "r", url: MERGED_PR }] }, { description: WITH_CHECKS });
  const logged = await captureStderr(() => uncommentable.pool.refreshTracker());
  assert.equal(uncommentable.entry().afterMerge?.length, 1, "the board still lists it");
  assert.ok(logged.some((line) => line.includes("NBF-1: its After-merge checks are on the board; this tracker cannot post them as a comment")), logged.join("\n"));
});

test("A11-173: an After-merge comment the tracker refuses is tried again at the next refresh, and never posted twice", async () => {
  const comments: PostedComment[] = [];
  const { pool, entry } = completing({ kind: "ready-pr", prs: [{ repo: "r", url: MERGED_PR }] }, { description: WITH_CHECKS, comments, refuseComments: 1 });
  const logged = await captureStderr(() => pool.refreshTracker());
  assert.deepEqual([comments, entry().afterMergePosted, entry().afterMerge?.length], [[], undefined, 1], "refused: not posted, still listed on the board");
  assert.ok(logged.some((line) => line.includes("NBF-1: its After-merge checks could not be posted as a comment, and are tried again at the next refresh: Linear answered 500")), logged.join("\n"));
  await pool.refreshTracker();
  await pool.refreshTracker();
  assert.deepEqual([comments.length, entry().afterMergePosted], [1, true], "posted at the next refresh, and once");
});

const NO_OWNER_CHECK = "## Done-when\n\n### After merge (who runs it)\n\n- The card draws.\n";

test("HEY-25: the After-merge comment names who runs a line with no owner, on the refresh that lists it", async () => {
  const comments: PostedComment[] = [];
  await completing({ kind: "ready-pr", prs: [{ repo: "r", url: MERGED_PR }] }, { description: NO_OWNER_CHECK, comments }).pool.refreshTracker();
  assert.deepEqual(comments.map(({ body }) => body.split("\n").slice(1)), [["- The card draws. (run by an agent)"]]);
});

test("HEY-25: with the checks file unreadable no After-merge comment is posted, and the log says why; it is posted once the file reads", async () => {
  const comments: PostedComment[] = [];
  const { pool, entry, checksPath } = completing({ kind: "ready-pr", prs: [{ repo: "r", url: MERGED_PR }] }, { description: NO_OWNER_CHECK, comments });
  mkdirSync(dirname(checksPath), { recursive: true });
  writeFileSync(checksPath, "not json");
  const logged = await captureStderr(() => pool.refreshTracker());
  assert.deepEqual([comments, entry().afterMergePosted, entry().afterMerge?.length], [[], undefined, 1]);
  assert.ok(logged.some((line) => line.includes("the After-merge comments are not posted, since who runs each line cannot be read")), logged.join("\n"));
  rmSync(checksPath);
  await pool.refreshTracker();
  assert.equal(comments.length, 1);
});

test("HEY-25: the After-merge list comment is posted before the sweep posts any close", async () => {
  const comments: PostedComment[] = [];
  const { pool, checksPath } = completing({ kind: "ready-pr", prs: [{ repo: "r", url: MERGED_PR }] }, { description: NO_OWNER_CHECK, comments });
  saveChecks(checksPath, { checks: { "NBF-9#1": { id: "NBF-9#1", key: "NBF-9", url: null, line: "x", owner: null, runner: "agent", listedAt: 1, state: "passed", result: "seen", closedBy: "agent", closedAt: 2 } } });
  await pool.refreshTracker();
  assert.deepEqual(comments.map(({ key }) => key), ["NBF-1", "NBF-9"]);
});

const NINE_STEPS = ["# Plan", "", "### The steps", "", "| Step | What |", "| --- | --- |", ...Array.from({ length: 9 }, (_, i) => `| ${i + 1}. | step ${i + 1} |`), "", "### Proof", ""].join("\n");

/** NBF-1's step 2 of a nine-step plan ended on a ready pull request whose `Partial:` line is `partial`, over a tracker whose plan file is `plan`: the run before the board kept a record of steps.
 * The pull request is open while the run ends and merged after it, so the refresh the end starts cannot count the step, and log it, before a caller's capture begins (HEY-665).
 */
async function stepTwoMerged(partial: string, plan = NINE_STEPS) {
  const { tracker, source: tracked } = stepsTracker();
  const withPlan: TicketSource = { ...tracked, download: async (_ticket, directory) => {
    const file = join(directory, "NBF-1-plan-x.md");
    writeFileSync(file, plan);
    return [file];
  } };
  const outcome = { kind: "ready-pr", prs: [{ repo: "nbl-ui-platform-libs", url: STEP_2_PR }], partial };
  const codeHost = mergedWith(outcome, undefined, "open");
  const made = await endedOn(outcome, { max: 1, keys: ["NBF-1"], tickets: { plan: String.raw`-plan-[^/]*\.md$` }, options: { source: withPlan, codeHost } });
  await settled();
  mergedWith(outcome, codeHost);
  tracker.linkPull("NBF-1", STEP_2_PR, "merged");
  return { ...made, tracker };
}

test("A11-173: step 2 of a nine-step plan merges as Partial: step 2 of the plan, and step 3 is queued and briefed, saying the board counted it", async () => {
  const { pool, entry, settings, tracker } = await stepTwoMerged("step 2 of the plan (identity). Steps 3 to 9 remain");
  const logged = await captureStderr(() => pool.refreshTracker());
  const queued = entry("NBF-1");
  assert.deepEqual([queued.phase, queued.planSteps, queued.steps], ["queued", 9, [{ step: 2, of: 9, prs: [STEP_2_PR], counted: true }]], "the plan was read once, and step 2 is recorded as counted by the board");
  assert.equal(reasonOf(queued).line, "step 2 of 9 merged (counted by the board: the Partial line named no step); step 3 queued");
  assert.ok(logged.some((line) => line.includes("NBF-1: the Partial line named no step; counted as step 2 of 9; step 3 queued")), logged.join("\n"));
  await pool.tick();
  assert.equal(entry("NBF-1").phase, "running", "the next pass starts it with no person");
  const brief = readFileSync(join(ticketDirectory(settings, "NBF-1"), "brief.md"), "utf8");
  assert.ok(brief.includes("This run does step 3 of 9") && brief.includes(`- step 2 of 9: ${STEP_2_PR} (counted by the board: the Partial line named no step)`), "its brief names the step it does and the one the board counted");
  assert.match(brief, /named no step, so the board counted it as step 2 of 9\. Check the merged pull requests above against the plan before you start, do the first step none of them did, and name it `step <N> of <M>`/);
  assert.equal(tracker.ticketOf("NBF-1")?.status, "Backlog", "and no one moved the ticket in the tracker");
});

test("A11-173: an unnumbered Partial on a plan with no numbered steps, or on its last step, still stops, with its reason", async () => {
  const none = await stepTwoMerged("the docs", "# Plan\n\nJust do it.\n");
  await none.pool.refreshTracker();
  assert.deepEqual([none.entry("NBF-1").phase, none.entry("NBF-1").planSteps, runStatus(none.entry("NBF-1"))], ["finished", 0, "needs-you"], "0 is recorded, so the plan is not read again");
  assert.equal(reasonOf(none.entry("NBF-1")).line, "Off the escalation list: Partial merged: the docs. It names no step, and the plan has no numbered steps, so nothing was queued: close the ticket, and file what remains as its own ticket, starting from: \"the docs\"");
  const last = await stepTwoMerged("step 9 of the plan");
  await last.pool.refreshTracker();
  assert.deepEqual([last.entry("NBF-1").phase, runStatus(last.entry("NBF-1"))], ["finished", "needs-you"]);
  assert.equal(reasonOf(last.entry("NBF-1")).line, "Off the escalation list: Partial merged: step 9 of the plan. The board counted it as step 9 of 9, the last, with Partial: the last step closes the ticket");
});

test("A11-173: the next step after an unnumbered Partial starts with no dismissal and no state move in the tracker", async () => {
  const { pool, entry, fakeHerdr, tracker } = await stepTwoMerged("step 2 of the plan");
  const before = tracker.ticketOf("NBF-1");
  await pool.refreshTracker();
  await pool.tick();
  assert.equal(entry("NBF-1").phase, "running", "queued and started by the board alone");
  assert.equal(fakeHerdr.calls.some((arguments_) => arguments_.includes("dismiss")), false, "nobody dismissed it");
  assert.deepEqual(tracker.ticketOf("NBF-1"), before, "and the ticket is where it was in the tracker");
  assert.deepEqual(tracker.claimed.length, 1, "this instance's claim is the one it already holds");
});

const LABELLED = "## Acceptance\n\n* After merge: the page draws.\n";
const A_DAY_AFTER_IT_FINISHED = 5 + 24 * 60 * 60 * 1000;

/**
 * A pool whose one run, NBF-1 with a labelled After-merge line, finished at 5 on a pull request that merged, on a board whose clock is `now`.
 * @param now the board's clock
 * @param comments where the comments posted on the ticket are collected
 */
function finishedAtFive(now: Clock, comments: PostedComment[]) {
  const tracker: TicketSource = { ...doneTracker().tracker, pullStates: async () => new Map([["NBF-1", { [MERGED_PR]: "merged" as const }]]), comment: async (key, body) => { comments.push({ key, body }); } };
  const run = setup({ max: 1, keys: ["NBF-1"], source: tracker, now });
  const queued = enqueue(emptyQueue(1), [{ ...ticket("NBF-1"), description: LABELLED }], { choice: { model: "sonnet", effort: "high" }, now: 0 });
  run.store.set(finish(queued, "NBF-1", { outcome: { kind: "ready-pr", prs: [{ repo: "r", url: MERGED_PR }] }, now: 5 }));
  return run;
}

test("HEY-549: the board's first pass lists nothing for a run that finished more than a day before it, and says which it passed over, once", async () => {
  const comments: PostedComment[] = [];
  let now = A_DAY_AFTER_IT_FINISHED + 1;
  const { pool, entry, store } = finishedAtFive(() => now, comments);
  const logged = await captureStderr(() => pool.refreshTracker());
  assert.deepEqual([comments, entry("NBF-1").afterMerge, entry("NBF-1").afterMergePassedOver, store.get().afterMergeReadFrom], [[], undefined, true, now]);
  assert.equal(logged.filter((line) => line.includes("are not listed by themselves: NBF-1")).length, 1, logged.join("\n"));
  now += 1;
  const again = await captureStderr(() => pool.refreshTracker());
  assert.deepEqual([comments, store.get().afterMergeReadFrom], [[], now - 1], "not listed later either, and the time is kept");
  assert.ok(again.every((line) => !line.includes("are not listed by themselves")), again.join("\n"));
});

test("HEY-549: a run that finished within a day of the first pass is listed", async () => {
  const comments: PostedComment[] = [];
  const { pool, entry } = finishedAtFive(() => A_DAY_AFTER_IT_FINISHED, comments);
  await pool.refreshTracker();
  assert.deepEqual([comments.length, entry("NBF-1").afterMerge, entry("NBF-1").afterMergePassedOver], [1, [{ line: "After merge: the page draws.", owner: null }], undefined]);
});
