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

import type { TicketSource } from "../../../plugins/contracts/tracker.types.ts";
import { createFakeTracker } from "../../../plugins/fakes/tracker.ts";
import { releasingAfter } from "../../pool-settle/pool-settled-fixture.ts";
import type { QueueAfter } from "../../queue/queue-after-writing.types.ts";
import { writerStatus } from "../../queue/queue-entries-and-outcomes.ts";
import { writerOf } from "../../queue-store/queue.ts";
import { REVIEWER_LOGIN } from "../../reviewer-port/reviewer-port.ts";
import { CREATED_FILE } from "../../run-filing/writer/created-tickets.ts";
import { WRITER_FILE } from "../../worker-files/worker-files.ts";
import { readyRun } from "../fixtures/pull-and-reviewer-fixture.test.support.ts";
import { feedbackPull, ghFor } from "../fixtures/pull-and-reviewer-fixture/described-pulls.test.support.ts";
import { roundStarted } from "../fixtures/pull-and-reviewer-fixture/feedback-rounds.test.support.ts";
import { REVIEWING } from "../fixtures/pull-and-reviewer-fixture/reviewer-port-fakes.test.support.ts";
import { agentIs } from "../fixtures/run-setup-fixture.test.support.ts";
import { source } from "../fixtures/run-setup-fixture/default-tracker.test.support.ts";
import { filesThenEnds, leaveOutcome, recordFiled, recordOf, workingRun, WRITER, writerSettled, writing } from "../fixtures/tracker-and-writer-fixture.test.support.ts";
import { filingTracker, ticketOf, trackerOf } from "../fixtures/tracker-and-writer-fixture/board-trackers.test.support.ts";
import { reviewOn } from "../fixtures/tracker-and-writer-fixture/review-records.test.support.ts";
import { unpostedReviewer } from "../fixtures/tracker-and-writer-fixture/reviewer-ports.test.support.ts";
import type { QueuedWritten } from "../pool-seams.types.ts";
import type { NotQueuedNote, StillWanted, StopRun, WritingRequest } from "./reviewer-waits-and-queued-writes.types.ts";

test("a reviewer still working is left alone: no repost, prompt or line on the run, and a review already at the head triggers nothing", async () => {
  const working = unpostedReviewer({ settled: "working" });
  const context = await readyRun(ghFor({ 1: feedbackPull() }), { tickets: REVIEWING, reviewerPort: working.port });
  for (let watch = 0; watch < 3; watch += 1) {
    await context.pool.watchFeedback();
    await roundStarted();
  }
  assert.deepEqual([working.posts, working.prompts], [[], []], "nothing is posted or prompted while it works");
  assert.equal(context.entry("NBF-1").verdictNotPosted, undefined);

  const reviewed = unpostedReviewer();
  const approvedPulls: Record<number, unknown> = { 1: feedbackPull({ reviews: [reviewOn(REVIEWER_LOGIN, "APPROVED", "h1")] }) };
  const approved = await readyRun(ghFor(approvedPulls), { tickets: REVIEWING, reviewerPort: reviewed.port });
  for (let watch = 0; watch < 2; watch += 1) {
    await approved.pool.watchFeedback();
    await roundStarted();
  }
  assert.deepEqual([reviewed.posts, reviewed.prompts], [[], []], "the negative control: a verdict on the head is on the pull request, so nothing is done");
  assert.equal(approved.entry("NBF-1").verdictNotPosted, undefined);
});

test("a head that moved is not unposted: nothing is posted for the head the reviewer was started for", async () => {
  const made = unpostedReviewer({ reposts: [{ posted: true }] });
  const pulls: Record<number, unknown> = { 1: feedbackPull() };
  const context = await readyRun(ghFor(pulls), { tickets: REVIEWING, reviewerPort: made.port });
  await context.pool.watchFeedback();
  await roundStarted();
  pulls[1] = feedbackPull({ head: "h2" });
  await context.pool.watchFeedback();
  await roundStarted();
  assert.deepEqual(made.posts, [], "the reviewer for h1 is not asked to post at h2");
  assert.equal(context.entry("NBF-1").verdictNotPosted, undefined);
});

test("a review the reviewer posted at its head and a person dismissed is posted, so nothing is re-posted over the dismissal", async () => {
  const made = unpostedReviewer({ reposts: [{ posted: true }] });
  const reviews: unknown[] = [];
  const context = await readyRun(ghFor({ 1: feedbackPull({ reviews }) }), { tickets: REVIEWING, reviewerPort: made.port });
  await context.pool.watchFeedback();
  await roundStarted();
  reviews.push(reviewOn(REVIEWER_LOGIN, "DISMISSED", "h1"));
  for (let watch = 0; watch < 2; watch += 1) {
    await context.pool.watchFeedback();
    await roundStarted();
  }
  assert.deepEqual([made.posts, made.prompts], [[], []], "the reviewer's dismissed review is on the pull request: its verdict is not unposted");
  assert.equal(context.entry("NBF-1").verdictNotPosted, undefined);
});

test("a writer run's filed tickets are shown once its agent is idle with its outcome: each key the record holds is read back and shown, and a key it does not hold fails the run", async () => {
  const tracker = trackerOf({ "NBF-1": { url: "https://linear.app/x/NBF-1" } });
  const { pool, status, name, dir, run, store } = writing({ request: {}, tickets: WRITER, tracker: tracker });
  await pool.tick();
  recordFiled(dir, ["NBF-1"]);
  leaveOutcome(dir, { kind: "created", created: ["NBF-1", "NBF-9"] });
  status.set(name, "working");
  await pool.tick();
  status.set(name, "idle");
  await pool.tick();
  await writerSettled();
  assert.equal(run().phase, "finished");
  assert.deepEqual(run().tickets.map(({ key, url }) => [key, url]), [["NBF-1", "https://linear.app/x/NBF-1"]], "the ticket made is shown as a link");
  assert.equal(run().failure, "it names NBF-9, a ticket it did not create", "a key the record does not hold fails the run, naming it");
  assert.equal(writerStatus(run()), "failed");
  assert.equal(store.get().entries.length, 0, "no ticket is queued by a writer run");
});

test("a run that files its ticket and attaches its plan ends done, with the key shown; a plan the board requires but the ticket lacks fails it, naming the ticket and still showing it", async () => {
  const withPlan = writing({ request: { id: "p1" }, tickets: { ...WRITER, plan: String.raw`-plan-[^/]*\.md$` }, tracker: trackerOf({ "NBF-1": { uploads: ["NBF-1-0001-plan-show.md"] } }) });
  await filesThenEnds(withPlan, { record: recordOf(["NBF-1"]), outcome: { kind: "created", created: ["NBF-1"] }, end: "done" });
  assert.deepEqual([withPlan.run().phase, withPlan.run().failure, writerStatus(withPlan.run())], ["finished", undefined, "done"], "POSITIVE CONTROL: a planned ticket ends done");

  const unplanned = writing({ request: { id: "p2" }, tickets: { ...WRITER, plan: String.raw`-plan-[^/]*\.md$` }, tracker: trackerOf({ "NBF-2": {} }) });
  await filesThenEnds(unplanned, { record: recordOf(["NBF-2"]), outcome: { kind: "created", created: ["NBF-2"] }, end: "done" });
  assert.equal(unplanned.run().failure, "NBF-2 has no plan attached", "the run fails naming the ticket");
  assert.deepEqual(unplanned.run().tickets.map(({ key }) => key), ["NBF-2"], "and the ticket is still shown");
});

/**
 * A run of `id` under a tracker the board files through, started, whose agent writes one ticket and goes idle.
 * @param id the request's id
 * @param tracker the tracker the board files through
 */
async function writesOneTicket(id: string, tracker: TicketSource) {
  const fixture = writing({ request: { id }, tickets: WRITER, tracker: tracker });
  await fixture.pool.tick();
  leaveOutcome(fixture.dir, { kind: "tickets", tickets: [{ ref: "a", title: "A", description: "B", priority: "low" }] });
  await agentIs(fixture, fixture.name, "working");
  await agentIs(fixture, fixture.name, "idle");
  await writerSettled();
  return fixture;
}

test("HEY-285: with a tracker the board can file through, a writer run is granted no filing tool, its brief says the board files, and its written tickets are filed and shown", async () => {
  const fixture = await writesOneTicket("f1", filingTracker());
  const written = readFileSync(join(fixture.dir, WRITER_FILE), "utf8");
  assert.deepEqual(JSON.parse(written), { mode: "quick", tools: [] });
  const brief = readFileSync(join(fixture.dir, "brief.md"), "utf8");
  assert.match(brief, /The board files your tickets/);
  assert.doesNotMatch(brief, /save_issue|CreateIssue|prepare_attachment_upload/);
  assert.deepEqual([writerStatus(fixture.run()), fixture.run().tickets.map(({ key, url }) => [key, url])], ["done", [["NBF-1", "https://linear.app/x/NBF-1"]]]);
});

test("HEY-285: a create the tracker refused fails the run with the reason, and the run is not asked again, since the ticket may be there", async () => {
  const fixture = await writesOneTicket("f2", filingTracker(async () => { throw new Error("Linear refused"); }));
  assert.equal(fixture.run().failure, "the board could not file its tickets: Linear refused");
  assert.equal(writerOf(fixture.store.get(), "f2-retry"), undefined);
});

test("HEY-579: a new-ticket run the board files for starts with a brief that lists its team's labels, and a Grill of an existing ticket does not", async () => {
  assert.match(await briefWithLabels({ id: "f4" }), /## The labels\n\nTeam `NBF` has these labels\..*`NBF label`\./);
  assert.doesNotMatch(await briefWithLabels({ id: "f5", mode: "grill", ticket: "NBF-1" }), /## The labels/);
});

/**
 * The brief a run of team NBF starts with, under a tracker the board files through that lists labels.
 * @param request the run's request, over the fixture's
 */
async function briefWithLabels(request: WritingRequest): Promise<string> {
  const setup = { ...createFakeTracker([]).setup, labels: async (team: string) => [`${team} label`] };
  const fixture = writing({ request: { team: "NBF", ...request }, tickets: WRITER, tracker: { ...filingTracker(), setup } });
  await fixture.pool.tick();
  return readFileSync(join(fixture.dir, "brief.md"), "utf8");
}

const doNothing = (): void => {};

test("HEY-285: a run stopped while the board files its ticket shows the ticket that was filed, and is not asked again", async () => {
  let stop: StopRun = doNothing;
  const fixture = writing({ request: { id: "f3" }, tickets: WRITER, tracker: filingTracker(async () => (stop(), { key: "NBF-1", url: "https://linear.app/x/NBF-1" })) });
  stop = () => fixture.pool.stopWriterRun("f3");
  await fixture.pool.tick();
  leaveOutcome(fixture.dir, { kind: "tickets", tickets: [{ ref: "a", title: "A", description: "B", priority: "low" }] });
  await agentIs(fixture, fixture.name, "working");
  await agentIs(fixture, fixture.name, "idle");
  await writerSettled();
  assert.deepEqual([fixture.run().tickets.map(({ key }) => key), writerOf(fixture.store.get(), "f3-retry")], [["NBF-1"], undefined]);
});

test("a run whose record cannot be read shows no ticket and fails, and a run whose outcome names no ticket fails as it says", async () => {
  const unreadable = writing({ request: { id: "u1" }, tickets: WRITER, tracker: trackerOf({ "NBF-1": {} }) });
  await filesThenEnds(unreadable, { record: "not a record\n", outcome: { kind: "created", created: ["NBF-1"] }, end: "done" });
  assert.deepEqual([unreadable.run().tickets, unreadable.run().failure], [[], `${CREATED_FILE} cannot be read, so the tickets it made cannot be checked`]);

  const none = await workingRun({ id: "u2" });
  leaveOutcome(none.dir, { kind: "created", created: [] });
  await agentIs(none, none.name, "idle");
  await writerSettled();
  assert.match(none.run().failure ?? "", /its created outcome names no ticket/);
});

const QUEUE_AFTER: QueueAfter = { model: "sonnet", effort: "high", plan: true };

/** The board's `queueWritten`, as the pool calls it: each call kept, answering `answer` (or throwing it, when it is an Error). */
function queueingBoard(answer?: QueuedWritten | Error) {
  const reply: QueuedWritten | Error = answer ?? { queued: 2 };
  const calls: [readonly string[], QueueAfter][] = [];
  const queueWritten = async (keys: readonly string[], after: QueueAfter, _isStillWanted: StillWanted): Promise<QueuedWritten> => {
    calls.push([keys, after]);
    if (Error.isError(reply)) throw reply;
    return reply;
  };
  return { calls, queueWritten };
}

test("A11-420: a run stamped queueAfter that ends created, with every ticket read back, queues them all in the order it made them, and records how many", async () => {
  const board = queueingBoard();
  const fixture = writing({ request: { id: "q1", queueAfter: QUEUE_AFTER }, tickets: WRITER, tracker: trackerOf({ "NBF-2": {}, "NBF-1": {} }), now: undefined, queueWritten: board.queueWritten });
  await filesThenEnds(fixture, { record: recordOf(["NBF-2", "NBF-1"]), outcome: { kind: "created", created: ["NBF-1", "NBF-2"] }, end: "done" });
  assert.deepEqual(board.calls, [[["NBF-2", "NBF-1"], QUEUE_AFTER]], "the order the record holds, on the stamped choice");
  assert.deepEqual([writerStatus(fixture.run()), fixture.run().failure, fixture.run().afterWriting], ["done", undefined, { queued: 2 }]);
});

test("A11-420: a run with no queueAfter, as every run queued before this change, queues nothing and records nothing", async () => {
  const board = queueingBoard();
  const fixture = writing({ request: { id: "q2" }, tickets: WRITER, tracker: trackerOf({ "NBF-1": {} }), now: undefined, queueWritten: board.queueWritten });
  await filesThenEnds(fixture, { record: recordOf(["NBF-1"]), outcome: { kind: "created", created: ["NBF-1"] }, end: "done" });
  assert.deepEqual([board.calls, writerStatus(fixture.run()), fixture.run().afterWriting], [[], "done", undefined]);
});

test("A11-420: a run stamped queueAfter that ends needs-human, names a ticket it did not make, or files one that cannot be read back queues none, and records why", async () => {
  const board = queueingBoard();
  const stopped = writing({ request: { id: "q3", queueAfter: QUEUE_AFTER }, tickets: WRITER, tracker: trackerOf({ "NBF-3": {} }), now: undefined, queueWritten: board.queueWritten });
  await filesThenEnds(stopped, { record: recordOf(["NBF-3"]), outcome: { kind: "needs-human", reason: "the attachment was refused", created: ["NBF-3"] }, end: "idle" });
  assert.deepEqual(stopped.run().afterWriting, { notQueued: "Written, but not queued: the run ended with a problem (the attachment was refused). They are in the backlog." });

  const unnamed = writing({ request: { id: "q4", queueAfter: QUEUE_AFTER }, tickets: WRITER, tracker: trackerOf({ "NBF-1": {} }), now: undefined, queueWritten: board.queueWritten });
  await filesThenEnds(unnamed, { record: recordOf(["NBF-1"]), outcome: { kind: "created", created: ["NBF-1", "NBF-9"] }, end: "done" });
  assert.deepEqual(unnamed.run().afterWriting, { notQueued: "Written, but not queued: the run ended with a problem (it names NBF-9, a ticket it did not create). They are in the backlog." });

  const unreadable: TicketSource = { ...source, read: async (key) => { if (key === "NBF-2") throw new Error("fetch failed"); return ticketOf(key); } };
  const unread = writing({ request: { id: "q5", queueAfter: QUEUE_AFTER }, tickets: WRITER, tracker: unreadable, now: undefined, queueWritten: board.queueWritten });
  await filesThenEnds(unread, { record: recordOf(["NBF-1", "NBF-2"]), outcome: { kind: "created", created: ["NBF-1", "NBF-2"] }, end: "done" });
  assert.deepEqual([writerStatus(unread.run()), unread.run().afterWriting], ["done", { notQueued: "Written, but not queued: NBF-2 could not be read back from the tracker. They are in the backlog." }],
    "the run is done, since the ticket is filed, and none of its tickets is queued");
  assert.deepEqual(board.calls, [], "the board is never asked to queue any of them");
});

test("A11-420: a run whose queueing is refused, or throws, still ends done with its tickets filed, and records the queue's own sentence", async () => {
  const sentence = "NBF-1 is In Progress in the tracker and desk.99999999 claimed it, so another instance holds it";
  const refused = writing({ request: { id: "q6", queueAfter: QUEUE_AFTER }, tickets: WRITER, tracker: trackerOf({ "NBF-1": {} }), now: undefined, queueWritten: queueingBoard({ refused: sentence }).queueWritten });
  await filesThenEnds(refused, { record: recordOf(["NBF-1"]), outcome: { kind: "created", created: ["NBF-1"] }, end: "done" });
  assert.deepEqual([writerStatus(refused.run()), refused.run().tickets.map(({ key }) => key), refused.run().afterWriting],
    ["done", ["NBF-1"], { notQueued: `Written, but not queued: ${sentence}. They are in the backlog.` }]);

  const threw = writing({ request: { id: "q7", queueAfter: QUEUE_AFTER }, tickets: WRITER, tracker: trackerOf({ "NBF-1": {} }), now: undefined, queueWritten: queueingBoard(new Error("fetch failed\nat line 2")).queueWritten });
  await filesThenEnds(threw, { record: recordOf(["NBF-1"]), outcome: { kind: "created", created: ["NBF-1"] }, end: "done" });
  assert.deepEqual([writerStatus(threw.run()), threw.run().afterWriting],
    ["done", { notQueued: "Written, but not queued: could not add them to the queue: fetch failed. They are in the backlog." }]);
});

test("A11-420: a run stopped while its tickets are being read for the queue queues none: the board is told it is no longer wanted, and the stop's record stands", async () => {
  const gate: PromiseWithResolvers<void> = Promise.withResolvers();
  const wanted: boolean[] = [];
  let isAsked = false;
  const queueWritten = async (_keys: readonly string[], _after: QueueAfter, isStillWanted: StillWanted): Promise<QueuedWritten> => {
    isAsked = true;
    await gate.promise;
    wanted.push(isStillWanted());
    return isStillWanted() ? { queued: 1 } : { refused: "stopped" };
  };
  const fixture = writing({ request: { id: "q9", queueAfter: QUEUE_AFTER }, tickets: WRITER, tracker: trackerOf({ "NBF-1": {} }), now: undefined, queueWritten: queueWritten });
  await releasingAfter(gate.resolve, async () => {
    await filesThenEnds(fixture, { record: recordOf(["NBF-1"]), outcome: { kind: "created", created: ["NBF-1"] }, end: "done", heldAt: () => isAsked });
    assert.equal(fixture.run().phase, "running", "the run waits on its queueing");
    assert.ok(fixture.pool.workNames().includes("the end of the new-ticket run q9"), fixture.pool.workNames().join("; "));
    fixture.pool.stopWriterRun("q9");
  });
  await writerSettled();
  assert.deepEqual(wanted, [false], "asked after the stop, it is no longer wanted");
  assert.deepEqual([fixture.run().failure, fixture.run().afterWriting], ["stopped on the board", { notQueued: "Written, but not queued: the request was stopped on the board. They are in the backlog." }]);
});

test("A11-420: a run stamped queueAfter whose outcome cannot be read fails, keeps what it filed unqueued, and records why", async () => {
  const board = queueingBoard();
  const fixture = writing({ request: { id: "q8", queueAfter: QUEUE_AFTER }, tickets: WRITER, tracker: trackerOf({ "NBF-1": {} }), now: undefined, queueWritten: board.queueWritten });
  await filesThenEnds(fixture, { record: recordOf(["NBF-1"]), outcome: { kind: "made-up" }, end: "done" });
  assert.equal(writerStatus(fixture.run()), "failed");
  assert.match("notQueued" in (fixture.run().afterWriting ?? {}) ? (fixture.run().afterWriting as NotQueuedNote).notQueued : "", /^Written, but not queued: the run failed \(.+\)\. They are in the backlog\.$/);
  assert.deepEqual(board.calls, []);
});

test("a quick run that stops on a needs-human outcome fails with its reason, and keeps the ticket it filed before it stopped", async () => {
  const fixture = writing({ request: { id: "n1" }, tickets: WRITER, tracker: trackerOf({ "NBF-3": {} }) });
  const { run } = fixture;
  await filesThenEnds(fixture, { record: recordOf(["NBF-3"]), outcome: { kind: "needs-human", reason: "the attachment was refused", created: ["NBF-3"] }, end: "idle" });
  assert.deepEqual([run().phase, run().failure, run().tickets.map(({ key }) => key)], ["finished", "the attachment was refused", ["NBF-3"]]);
});
