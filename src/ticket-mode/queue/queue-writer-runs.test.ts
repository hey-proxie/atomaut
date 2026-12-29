/**
 * The new-ticket requests the board queues and runs, and how a queue file written by an older board is read.
 */
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { present } from "../../lib/present.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { withoutKeys } from "../../lib/values/without-keys.ts";
import { dismissFinishedWriters, dismissWriter, emptyQueue, loadQueue, markWriterRunning, markWriterStarting, queueWriter, saveQueue, stopWriter, writerEnded, writerFailed, writerOf, writerResumed, writerToStart, writerWaiting } from "../queue-store/queue.ts";
import { LEGACY_CREATING_FAILURE, LEGACY_REVIEW_FAILURE } from "../queue-store/queue/saved-writer.ts";
import { liveRunCount } from "./live-runs.ts";
import { enqueue, type Queue, writerStatus } from "./queue-entries-and-outcomes.ts";
import { choice, ticket } from "./queue-fixture.ts";
import { finish, markRunning, markStarting, park, pauseQueue, unpark } from "./queue-transitions.ts";
import type { DraftCreated } from "./queue-writer-runs.types.ts";

const request = { id: "w1", request: "Show the requests a person made", mode: "quick" as const, placement: "auto" as const, form: {} };

/**
 * A ticket the run filed, as the board holds it once the tracker has read it back.
 * @param key the ticket's identifier
 */
const filed = (key: string) => ({ key, url: `https://linear.app/x/${key}`, inPick: true });

/**
 * `queue` with its writer run `w1` started, and running in workspace `ws` and pane `p`.
 * @param queue the queue the writer run is queued on
 */
const runningFrom = (queue: Queue): Queue => markWriterRunning(markWriterStarting(queue, "w1", 2), "w1", { workspace: "ws", pane: "p" });

test("a writer run is queued, starts on a free slot, and holds one while it runs and while it starts", () => {
  let queue = queueWriter(emptyQueue(1), request, 1);
  assert.equal(writerToStart(queue)?.id, "w1");
  queue = markWriterStarting(queue, "w1", 2);
  assert.equal(writerToStart(queue), undefined, "its slot is held while it starts");
  assert.equal(liveRunCount(queue), 1);
  queue = markWriterRunning(queue, "w1", { workspace: "ws", pane: "p" });
  const writingRun = present(writerOf(queue, "w1"), "the writer run with id w1");
  assert.equal(writerStatus(writingRun), "writing");
  queue = writerEnded(queue, "w1", { ended: { tickets: [filed("NBF-1")] }, now: 4 });
  assert.equal(liveRunCount(queue), 0, "a run that has ended holds no slot");
  const doneRun = present(writerOf(queue, "w1"), "the writer run with id w1");
  assert.equal(writerStatus(doneRun), "done");
  assert.deepEqual(writerOf(queue, "w1")?.tickets, [filed("NBF-1")]);
});

test("A11-199: a writer run records the placement it is queued with", () => {
  const manual = queueWriter(emptyQueue(1), { ...request, placement: "manual", form: { priority: "low" } }, 1);
  assert.deepEqual([writerOf(manual, "w1")?.placement, writerOf(manual, "w1")?.form], ["manual", { priority: "low" }]);
});

test("a writer run records the model and effort it is queued with, and a run queued without them records none", () => {
  const queue = queueWriter(emptyQueue(1), { ...request, model: "sonnet", effort: "max" }, 1);
  assert.deepEqual([writerOf(queue, "w1")?.model, writerOf(queue, "w1")?.effort], ["sonnet", "max"]);
  const fresh = queueWriter(emptyQueue(1), request, 1);
  assert.equal(writerOf(fresh, "w1")?.model, undefined, "a run queued before the choice was stamped has none, so it starts on the host file's");
});

test("A11-129: a grill run whose agent ends its turn on a question is Waiting, with the question and when the wait began; the same question is no change, and the answer resumes it", () => {
  const grill = { ...request, mode: "grill" as const };
  let queue = runningFrom(queueWriter(emptyQueue(1), grill, 1));
  queue = writerWaiting(queue, "w1", { question: "Q1: editable or read-only?", now: 10 });
  const waitingWriter = present(writerOf(queue, "w1"), "the writer run with id w1");
  assert.deepEqual([writerStatus(waitingWriter), writerOf(queue, "w1")?.waiting], ["waiting", { question: "Q1: editable or read-only?", since: 10 }]);
  assert.equal(liveRunCount(queue), 1, "it holds its slot while the person answers");
  assert.deepEqual(writerWaiting(queue, "w1", { question: "Q1: editable or read-only?", now: 99 }), queue, "the same question keeps its time, so the board is not rewritten each pass");
  queue = writerWaiting(queue, "w1", { question: "Q2: which goal?", now: 20 });
  assert.deepEqual(writerOf(queue, "w1")?.waiting, { question: "Q2: which goal?", since: 20 }, "a new question starts a new wait");
  queue = writerResumed(queue, "w1", 30);
  assert.equal(writerOf(queue, "w1")?.waiting, undefined, "the answer clears the wait");
  assert.equal(writerOf(queue, "w1")?.startedAt, 30, "and the working clock starts again from it");
  const resumedWriter = present(writerOf(queue, "w1"), "the writer run with id w1");
  assert.equal(writerStatus(resumedWriter), "writing");
  assert.deepEqual(writerResumed(queue, "w1", 40), queue, "a run that is not waiting is unchanged");
});

test("A11-129: a waiting run that fails or files its tickets is no longer waiting, and the run's terminal is kept on the record", () => {
  const grillQueue = queueWriter(emptyQueue(1), { ...request, mode: "grill" as const }, 1);
  const waiting = writerWaiting(runningFrom(grillQueue), "w1", { question: "a question", now: 3 });
  const failed = present(writerOf(writerFailed(waiting, "w1", { failure: "nobody answered its question for 4 hours", now: 4 }), "w1"), "the writer run w1 after it failed");
  assert.deepEqual([writerStatus(failed), failed.waiting, failed.workspace, failed.pane], ["failed", undefined, "ws", "p"], "a failed run keeps its workspace on the record");
  const endedQueue = writerEnded(waiting, "w1", { ended: { tickets: [filed("NBF-2")] }, now: 4 });
  const done = present(writerOf(endedQueue, "w1"), "the writer run w1 after it ended");
  assert.equal(done.waiting, undefined, "a run that filed its tickets has its answer, and no question");
});

test("A11-129: a run that ends keeps the terminal it was in once its workspace and pane are cleared, so a link to that terminal can say it ended", () => {
  const queued = enqueue(emptyQueue(3), [ticket("A")], { choice, now: 1 });
  const started = markRunning(markStarting(queued, "A", { now: 2 }), "A", { workspace: "w1", pane: "w1:p1" });
  const ended = finish(started, "A", { outcome: { kind: "done", reason: "shipped", evidence: [] }, now: 5 }).entries[0];
  assert.deepEqual([ended.workspace, ended.pane, ended.lastTerminal], [undefined, undefined, { workspace: "w1", pane: "w1:p1" }]);
  const parked = unpark(park(started, "A", { outcome: { kind: "needs-human", reason: "a question" }, now: 5 }), "A").entries[0];
  assert.deepEqual(parked.lastTerminal, { workspace: "w1", pane: "w1:p1" }, "a parked run that is unparked keeps it too");
});

test("a writer run waits for a worker slot as a ticket does, and is not held by Pause", () => {
  let queue = pauseQueue(emptyQueue(1));
  queue = queueWriter(queue, request, 1);
  assert.equal(writerToStart(queue)?.id, "w1", "a person asked for it: Pause does not hold it");
  queue = queueWriter(queue, { ...request, id: "w2" }, 2);
  queue = markWriterStarting(queue, "w1", 3);
  assert.equal(writerToStart(queue), undefined, "one slot, held by the first");
});

test("at most three writer runs are unfinished at once, and a fourth is refused naming why", () => {
  let queue = emptyQueue(3);
  for (const id of ["a", "b", "c"]) queue = queueWriter(queue, { ...request, id }, 1);
  assert.throws(() => queueWriter(queue, { ...request, id: "d" }, 2), /3 new-ticket requests are unfinished already/);
  queue = writerFailed(queue, "a", { failure: "stopped", now: 3 });
  assert.equal(queueWriter(queue, { ...request, id: "d" }, 4).writers?.length, 4, "a finished one does not count");
});

test("a grill run is running while it waits on the person between its questions: it holds its slot, and is not queued again", () => {
  const queue = runningFrom(queueWriter(emptyQueue(1), { ...request, mode: "grill" }, 1));
  assert.equal(writerOf(queue, "w1")?.phase, "running");
  const grillRun = present(writerOf(queue, "w1"), "the writer run with id w1");
  assert.equal(writerStatus(grillRun), "writing");
  assert.equal(liveRunCount(queue), 1, "a grill run holds its slot while the person answers");
  assert.equal(writerToStart(queue), undefined, "a running run is not queued again");
});

test("a run that files no ticket and fails says why, and keeps any ticket it made before it stopped", () => {
  const running = runningFrom(queueWriter(emptyQueue(1), request, 1));
  const stopped = writerEnded(running, "w1", { ended: { tickets: [filed("NBF-4")], failure: "its attachment was refused (500)" }, now: 3 });
  const failedRun = present(writerOf(stopped, "w1"), "the writer run w1 after it stopped");
  assert.deepEqual([writerStatus(failedRun), writerOf(stopped, "w1")?.failure], ["failed", "its attachment was refused (500)"]);
  assert.deepEqual(writerOf(stopped, "w1")?.tickets, [filed("NBF-4")], "the ticket stays made, and is shown with the failure");
  assert.equal(writerOf(writerEnded(running, "w1", { ended: { tickets: [] }, now: 3 }), "w1")?.failure, undefined, "a run that ends with no failure is done");
});

test("a stopped run keeps the tickets it made, and a finished run dismisses once, while one still under way must be stopped first", () => {
  let queue = runningFrom(queueWriter(emptyQueue(1), request, 1));
  assert.throws(() => dismissWriter(queue, "w1"), /stop the new-ticket request before you dismiss it/);
  queue = stopWriter(queue, "w1", { now: 4 });
  assert.equal(writerOf(queue, "w1")?.failure, "stopped on the board");
  queue = stopWriter(queue, "w1", { now: 5 });
  assert.equal(writerOf(queue, "w1")?.finishedAt, 4, "a finished run is not changed by a stop");
  queue = dismissWriter(queue, "w1");
  assert.deepEqual(queue.writers, []);
});

test("A11-420: a run stamped queueAfter keeps its stamp, records how its queueing went as it ends, and a stopped one records that it was not queued", () => {
  const after = { model: "sonnet", effort: "high", plan: true };
  const running = runningFrom(queueWriter(emptyQueue(1), { ...request, queueAfter: after }, 1));
  assert.deepEqual(writerOf(running, "w1")?.queueAfter, after);
  const ended = writerOf(writerEnded(running, "w1", { ended: { tickets: [filed("NBF-4")], afterWriting: { queued: 1 } }, now: 3 }), "w1");
  assert.deepEqual([ended?.queueAfter, ended?.afterWriting], [after, { queued: 1 }]);
  assert.deepEqual(writerOf(stopWriter(running, "w1", { now: 4 }), "w1")?.afterWriting, { notQueued: "Written, but not queued: the request was stopped on the board. They are in the backlog." });
  const plain = runningFrom(queueWriter(emptyQueue(1), request, 1));
  assert.equal(writerOf(stopWriter(plain, "w1", { now: 4 }), "w1")?.afterWriting, undefined, "a run that keeps its tickets in the backlog records nothing");
});

test("dismissFinishedWriters removes every finished new-ticket request in one step and leaves runs under way and the board's check runs", () => {
  let queue = emptyQueue(3);
  for (const id of ["w1", "w2", "w3"]) queue = queueWriter(queue, { ...request, id }, 1);
  queue = writerEnded(queue, "w1", { ended: { tickets: [filed("NBF-4")] }, now: 2 });
  queue = writerFailed(queue, "w2", { failure: "no team", now: 3 });
  const cleared = dismissFinishedWriters(queue);
  assert.deepEqual(cleared.writers?.map((run) => [run.id, run.phase]), [["w3", "queued"]], "a queued run stays; both finished ones, Done and Failed, go");
  assert.equal(dismissFinishedWriters(cleared).writers?.length, 1, "nothing finished: nothing changes");
  assert.deepEqual(dismissFinishedWriters(queue, ["w2"]).writers?.map((run) => run.id), ["w1", "w3"], "only the finished runs named go: w1 is finished and not named, w3 is under way");
  assert.deepEqual(dismissFinishedWriters(queue, ["w3"]).writers?.map((run) => run.id), ["w1", "w2", "w3"], "a run under way is not dismissed even when it is named");
  assert.deepEqual(dismissFinishedWriters(queue, []).writers?.map((run) => run.id), ["w1", "w2", "w3"], "no ids named, none go");
  const check = writerEnded(queueWriter(emptyQueue(1), { ...request, id: "c1", mode: "verify" as never }, 1), "c1", { ended: { tickets: [] }, now: 2 });
  assert.deepEqual(dismissFinishedWriters(check).writers?.map((run) => run.id), ["c1"], "a check run of the board is not a notification");
});

test("a writer run round-trips through the queue file with the tickets it filed", () => {
  const path = join(temporaryDirectory("ticket-queue-writers-"), "queue.json");
  const runningQueue = runningFrom(queueWriter(emptyQueue(2), request, 1));
  const queue = writerEnded(runningQueue, "w1", { ended: { tickets: [filed("NBF-1")], failure: "its plan is not attached" }, now: 3 });
  saveQueue(path, queue);
  const loaded = loadQueue(path, 2);
  assert.deepEqual(loaded.writers?.[0].tickets, [filed("NBF-1")]);
  assert.equal(loaded.writers?.[0].failure, "its plan is not attached");
  const oldDirectory = temporaryDirectory("ticket-queue-old-");
  assert.equal(loadQueue(join(oldDirectory, "queue.json"), 2).writers, undefined, "a file from before writer runs loads with none");
});

test("HEY-152: the queue file round-trips the record of repository moves, and a file from before it loads with none", () => {
  const path = join(temporaryDirectory("ticket-queue-moves-"), "queue.json");
  const moves = { "a11ign/agent-org": "hey-proxie/atomaut" };
  saveQueue(path, { ...emptyQueue(2), repoMoves: moves });
  assert.deepEqual(loadQueue(path, 2).repoMoves, moves);
  saveQueue(path, emptyQueue(2));
  assert.equal(loadQueue(path, 2).repoMoves, undefined, "a queue that learned none writes none");
});

/**
 * A draft the run filed, as the board holds it.
 * @param file the draft's file name
 * @param status the draft's status
 * @param created when the draft was created, if it was
 */
const draft = (file: string, status: string, created?: DraftCreated) => ({ id: `d-${file}`, file, status, created,
  draft: { title: file, why: "w", doneWhen: ["d"], notes: null, team: null, project: null, repo: null, goal: null, labels: [], priority: "none", parent: null,
    blocks: [], blockedBy: [], duplicates: [] }, duplicates: [] });

test("a run an older board left for review is failed, and an older grill run waiting is running again; a run an older board was filing is failed to check the tracker", () => {
  const path = join(temporaryDirectory("ticket-queue-legacy-"), "queue.json");
  const old = { entries: [], max: 1, paused: true, writers: [
    { ...request, phase: "finished", queuedAt: 1, finishedAt: 5, drafts: [draft("01-a.json", "pending")], rejected: [] },
    { ...request, id: "w2", phase: "waiting", question: "Which goal?", queuedAt: 1, startedAt: 1, drafts: [], rejected: [] },
    { ...request, id: "w3", phase: "creating", queuedAt: 1, startedAt: 1, drafts: [draft("01-c.json", "created", { key: "NBF-7", url: "u" }), draft("02-d.json", "creating")], rejected: [] },
  ] };
  writeFileSync(path, JSON.stringify(old));
  const loaded = loadQueue(path, 1);
  assert.equal(writerOf(loaded, "w1")?.failure, LEGACY_REVIEW_FAILURE);
  const legacyReviewRun = present(writerOf(loaded, "w1"), "the writer run w1 once loaded");
  assert.equal(writerStatus(legacyReviewRun), "failed");
  assert.deepEqual(writerOf(loaded, "w1")?.tickets, [], "no ticket is made from a draft left for review");
  assert.equal(writerOf(loaded, "w2")?.phase, "running", "its agent is still in its terminal");
  assert.equal(writerOf(loaded, "w2")?.startedAt, undefined, "and its clock starts again: a grill limit counts from the resume, not from an hours-old start");
  assert.equal(writerOf(loaded, "w3")?.failure, LEGACY_CREATING_FAILURE);
  assert.deepEqual(writerOf(loaded, "w3")?.tickets, [{ key: "NBF-7", url: "u", inPick: true }], "a ticket an older board made is kept, as made, and an absent flag meant in Pick");
});

test("A11-199: a writer run stored before placement existed is read with the placement its form implies, and one that names its placement keeps it", () => {
  const path = join(temporaryDirectory("ticket-queue-placement-"), "queue.json");
  const bare = withoutKeys(request, "placement");
  const stored = (id: string, form: object, placement?: string) => ({ ...bare, id, phase: "queued", queuedAt: 1, form, tickets: [], ...(placement !== undefined && { placement }) });
  writeFileSync(path, JSON.stringify({ entries: [], max: 1, paused: true, writers: [stored("w1", {}), stored("w2", { priority: "high" }), stored("w3", { repo: "a" }, "auto"), stored("w4", {}, "manual")] }));
  const loaded = loadQueue(path, 1);
  assert.deepEqual(["w1", "w2", "w3", "w4"].map((id) => writerOf(loaded, id)?.placement), ["auto", "manual", "auto", "manual"],
    "a run with no placement is auto without choices and manual with them; a stored placement is kept");
});

test("a legacy run that was creating its tickets, with every draft made, ends done: no ticket is left to make (A11-135)", () => {
  const path = join(temporaryDirectory("ticket-queue-legacy-done-"), "queue.json");
  const made = { id: "d-a", file: "01-a.json", status: "created", created: { key: "NBF-8", url: "u" },
    draft: { title: "a", why: "w", doneWhen: ["d"], notes: null, team: null, project: null, repo: null, goal: null, labels: [], priority: "none", parent: null,
      blocks: [], blockedBy: [], duplicates: [] }, duplicates: [] };
  writeFileSync(path, JSON.stringify({ entries: [], max: 1, paused: true, writers: [{ ...request, phase: "creating", queuedAt: 1, startedAt: 1, drafts: [made], rejected: [] }] }));
  const loaded = writerOf(loadQueue(path, 1), "w1");
  assert.deepEqual([loaded?.phase, loaded?.failure, loaded?.tickets.map(({ key }) => key)], ["finished", undefined, ["NBF-8"]]);
});
