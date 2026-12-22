/**
 * Split out of `src/ticket-mode/queue.test.ts` (part 3) so each test file stays within 500 lines (max-lines burndown).
 * Hooks and setup from the original file are repeated here so this part keeps its isolation.
 */
// @ts-check

import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { tmpDir } from "../lib/tmp-fixture.ts";
import { writeFileSync } from "node:fs";
import { runStatus } from "./board-view/pull-status-and-notes.ts";
import { replan } from "./queue/queue-ticket-text.ts";
import { liveRunCount } from "./queue/live-runs.ts";
import {
  enqueue, retry, type Outcome, type Queue, writerStatus,
} from "./queue/queue-entries-and-outcomes.ts";
import {
  approve, checkRound, conflictRound, holdForSession, keepCheckHeads, recordCheckHeads, respond,
  feedbackRound, MAX_FEEDBACK_ROUNDS, finish, markResumed, markRunning, markStarting, park,
  recordPullStates, pauseQueue, resumeQueue, unpark, pathsUnread, recordPaths, recordPullFiles,
  recordRetargets, recordVerdictNotPosted, unreadPaths,
} from "./queue/queue-transitions.ts";
import { nextStepRuns, planStepsUnread, queueNextStep } from "./queue/queue-next-step.ts";
import { talk } from "./queue/talk.ts";
import {
  emptyQueue, loadQueue, nextStarts, saveQueue, dismissFinishedWriters, dismissWriter,
  LEGACY_CREATING_FAILURE, LEGACY_REVIEW_FAILURE, markWriterRunning, markWriterStarting,
  queueWriter, stopWriter, writerEnded, writerFailed, writerOf, writerResumed, writerToStart,
  writerWaiting,
} from "./queue.ts";
import { keepQueueHeads } from "./queue/queue-merge-queue.ts";
import { withoutKeys } from "../lib/without-keys.ts";

import {
  ANSWERED, FIRST_STEP_PR, ON_PR, SECOND_STEP_PR, STEP_PATHS, choice, endedWith, entryOfA, filed,
  keys, mergedPartial, parkedOn, pr, queuedA, readyToMerge, request, ticket,
} from "./queue.test.support.ts";

test("A11-82: a queued review round holds its pull requests' paths, so a run that shares one waits for the round, which starts", () => {
  const queue = recordPaths(feedbackRound(readyToMerge({ paths: ["app:src/a.ts"] }), "A", "f", 9), new Map([["B", ["app:src/a.ts"]]]));
  assert.deepEqual(nextStarts(resumeQueue(queue), 0, 14).map((e) => e.ticket.key), ["A"], "B, queued first, waits for the round A is");
});

test("A11-82: a run whose plan is not read yet, or is planning, starts by its own rules: it is not held by a path, and a review round keeps its run's footprint", () => {
  const queue = feedbackRound(readyToMerge({ paths: ["app:src/a.ts"], plannedRepo: "app", pullFiles: { [pr.url]: ["src/b.ts"] } }), "A", "f", 9);
  assert.deepEqual([entryOfA(queue).paths, entryOfA(queue).plannedRepo, entryOfA(queue).pullFiles], [["app:src/a.ts"], "app", { [pr.url]: ["src/b.ts"] }], "the round carries the footprint");
  const retried = retry(endedWith({ kind: "needs-human", reason: "x" }, { review: [pr], paths: ["app:src/a.ts"] }), "A", 9);
  assert.deepEqual(entryOfA(retried).paths, ["app:src/a.ts"], "a retried review round keeps its paths");
  const plain = retry(endedWith({ kind: "needs-human", reason: "x" }, { paths: ["app:src/a.ts"] }), "A", 9);
  assert.equal(entryOfA(plain).paths, undefined, "a retried run reads its plan again");
  assert.equal(pathsUnread(entryOfA(plain)), true);
  assert.equal(pathsUnread({ ...entryOfA(plain), plan: { model: "opus", effort: "max" } }), false, "a planning run has no paths to read");
  assert.equal(pathsUnread({ ...entryOfA(plain), review: [pr] }), false, "a review round keeps its run's paths");
});

test("A11-82: paths are recorded on queued runs only, and the files of a pull request on finished runs only", () => {
  const queued = recordPaths(enqueue(emptyQueue(2), [ticket("A"), ticket("B")], choice, 1), new Map([["A", ["app:a.ts"]], ["B", []]]));
  assert.deepEqual(queued.entries.map((e) => e.paths), [["app:a.ts"], []], "an empty list is a plan read with no paths");
  assert.deepEqual(unreadPaths(queued), [], "both are read");
  const started = recordPaths(markStarting(queued, "A", 2), new Map([["A", ["app:other.ts"]]]));
  assert.deepEqual(entryOfA(started).paths, ["app:a.ts"], "a started run keeps what it started with");
  const finished = recordPullFiles(endedWith({ kind: "draft-pr", prs: [pr] }), "A", { [pr.url]: ["src/c.ts"] });
  assert.deepEqual(entryOfA(finished).pullFiles, { [pr.url]: ["src/c.ts"] });
  assert.equal(recordPullFiles(queuedA(), "A", { [pr.url]: ["x"] }).entries[0].pullFiles, undefined, "a queued run has no pull request to read");
});

test("a verdict that is not on a finished run's pull request is recorded on the run, and cleared once a review is on it", () => {
  const pr = { repo: "nbl-ui-netbox", url: "https://github.com/x/nbl-ui-netbox/pull/1" };
  const finished = endedWith({ kind: "draft-pr", prs: [pr] });
  const said = recordVerdictNotPosted(finished, "A", "verdict not posted: the reviewer ended without writing a verdict file");
  assert.equal(entryOfA(said).verdictNotPosted, "verdict not posted: the reviewer ended without writing a verdict file");
  const cleared = recordVerdictNotPosted(said, "A", undefined);
  assert.equal("verdictNotPosted" in entryOfA(cleared), false, "cleared: the key is gone, not left undefined");
  assert.deepEqual(entryOfA(cleared), entryOfA(finished), "and the run is otherwise as it was");
  const queued = queuedA();
  assert.equal("verdictNotPosted" in recordVerdictNotPosted(queued, "A", "x").entries[0], false, "a queued run has no pull request to say of");
});

test("A11-106: what a finished run's stacked pull requests need said of their bases is recorded on the run, and cleared once none needs it", () => {
  const pr = { repo: "agent-org", url: "https://github.com/a11ign/agent-org/pull/1749" };
  const finished = endedWith({ kind: "draft-pr", prs: [pr] });
  const note = { [pr.url]: "Needs retarget: x still targets nbf-1-fit, whose branch is gone: retarget it by hand" };
  const said = recordRetargets(finished, "A", note);
  assert.deepEqual(entryOfA(said).retargets, note);
  const cleared = recordRetargets(said, "A", undefined);
  assert.equal("retargets" in entryOfA(cleared), false, "cleared: the key is gone, not left undefined");
  assert.deepEqual(entryOfA(cleared), entryOfA(finished), "and the run is otherwise as it was");
  assert.equal("retargets" in recordRetargets(queuedA(), "A", note).entries[0], false, "a queued run has no pull request to say of");
});

test("a writer run is queued, starts on a free slot, and holds one while it runs and while it starts", () => {
  let queue = queueWriter(emptyQueue(1), request, 1);
  assert.equal(writerToStart(queue)?.id, "w1");
  queue = markWriterStarting(queue, "w1", 2);
  assert.equal(writerToStart(queue), undefined, "its slot is held while it starts");
  assert.equal(liveRunCount(queue), 1);
  queue = markWriterRunning(queue, "w1", "ws", "p");
  assert.equal(writerStatus(writerOf(queue, "w1")!), "writing");
  queue = writerEnded(queue, "w1", { tickets: [filed("NBF-1")] }, 4);
  assert.equal(liveRunCount(queue), 0, "a run that has ended holds no slot");
  assert.equal(writerStatus(writerOf(queue, "w1")!), "done");
  assert.deepEqual(writerOf(queue, "w1")?.tickets, [filed("NBF-1")]);
});

test("A11-199: a writer run records the placement it is queued with", () => {
  const manual = queueWriter(emptyQueue(1), { ...request, placement: "manual", form: { priority: "low" } }, 1);
  assert.deepEqual([writerOf(manual, "w1")?.placement, writerOf(manual, "w1")?.form], ["manual", { priority: "low" }]);
});

test("a writer run records the model and effort it is queued with, and a run queued without them records none", () => {
  const queue = queueWriter(emptyQueue(1), { ...request, model: "sonnet", effort: "max" }, 1);
  assert.deepEqual([writerOf(queue, "w1")?.model, writerOf(queue, "w1")?.effort], ["sonnet", "max"]);
  assert.equal(writerOf(queueWriter(emptyQueue(1), request, 1), "w1")?.model, undefined, "a run queued before the choice was stamped has none, so it starts on the host file's");
});

test("A11-129: a grill run whose agent ends its turn on a question is Waiting, with the question and when the wait began; the same question is no change, and the answer resumes it", () => {
  const grill = { ...request, mode: "grill" as const };
  let queue = markWriterRunning(markWriterStarting(queueWriter(emptyQueue(1), grill, 1), "w1", 2), "w1", "ws", "p");
  queue = writerWaiting(queue, "w1", "Q1: editable or read-only?", 10);
  assert.deepEqual([writerStatus(writerOf(queue, "w1")!), writerOf(queue, "w1")?.waiting], ["waiting", { question: "Q1: editable or read-only?", since: 10 }]);
  assert.equal(liveRunCount(queue), 1, "it holds its slot while the person answers");
  assert.deepEqual(writerWaiting(queue, "w1", "Q1: editable or read-only?", 99), queue, "the same question keeps its time, so the board is not rewritten each pass");
  queue = writerWaiting(queue, "w1", "Q2: which goal?", 20);
  assert.deepEqual(writerOf(queue, "w1")?.waiting, { question: "Q2: which goal?", since: 20 }, "a new question starts a new wait");
  queue = writerResumed(queue, "w1", 30);
  assert.equal(writerOf(queue, "w1")?.waiting, undefined, "the answer clears the wait");
  assert.equal(writerOf(queue, "w1")?.startedAt, 30, "and the working clock starts again from it");
  assert.equal(writerStatus(writerOf(queue, "w1")!), "writing");
  assert.deepEqual(writerResumed(queue, "w1", 40), queue, "a run that is not waiting is unchanged");
});

test("A11-129: a waiting run that fails or files its tickets is no longer waiting, and the run's terminal is kept on the record", () => {
  const waiting = writerWaiting(markWriterRunning(markWriterStarting(queueWriter(emptyQueue(1), { ...request, mode: "grill" as const }, 1), "w1", 2), "w1", "ws", "p"), "w1", "a question", 3);
  const failed = writerOf(writerFailed(waiting, "w1", "nobody answered its question for 4 hours", 4), "w1")!;
  assert.deepEqual([writerStatus(failed), failed.waiting, failed.workspace, failed.pane], ["failed", undefined, "ws", "p"], "a failed run keeps its workspace on the record");
  const done = writerOf(writerEnded(waiting, "w1", { tickets: [filed("NBF-2")] }, 4), "w1")!;
  assert.equal(done.waiting, undefined, "a run that filed its tickets has its answer, and no question");
});

test("A11-129: a run that ends keeps the terminal it was in once its workspace and pane are cleared, so a link to that terminal can say it ended", () => {
  const started = markRunning(markStarting(enqueue(emptyQueue(3), [ticket("A")], choice, 1), "A", 2), "A", "w1", "w1:p1");
  const ended = finish(started, "A", { kind: "done", reason: "shipped", evidence: [] }, 5).entries[0];
  assert.deepEqual([ended.workspace, ended.pane, ended.lastTerminal], [undefined, undefined, { workspace: "w1", pane: "w1:p1" }]);
  const parked = unpark(park(started, "A", { kind: "needs-human", reason: "a question" }, 5), "A").entries[0];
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
  queue = writerFailed(queue, "a", "stopped", 3);
  assert.equal(queueWriter(queue, { ...request, id: "d" }, 4).writers?.length, 4, "a finished one does not count");
});

test("a grill run is running while it waits on the person between its questions: it holds its slot, and is not queued again", () => {
  let queue = markWriterRunning(markWriterStarting(queueWriter(emptyQueue(1), { ...request, mode: "grill" }, 1), "w1", 2), "w1", "ws", "p");
  assert.equal(writerOf(queue, "w1")?.phase, "running");
  assert.equal(writerStatus(writerOf(queue, "w1")!), "writing");
  assert.equal(liveRunCount(queue), 1, "a grill run holds its slot while the person answers");
  assert.equal(writerToStart(queue), undefined, "a running run is not queued again");
});

test("a run that files no ticket and fails says why, and keeps any ticket it made before it stopped", () => {
  const running = markWriterRunning(markWriterStarting(queueWriter(emptyQueue(1), request, 1), "w1", 2), "w1", "ws", "p");
  const stopped = writerEnded(running, "w1", { tickets: [filed("NBF-4")], failure: "its attachment was refused (500)" }, 3);
  assert.deepEqual([writerStatus(writerOf(stopped, "w1")!), writerOf(stopped, "w1")?.failure], ["failed", "its attachment was refused (500)"]);
  assert.deepEqual(writerOf(stopped, "w1")?.tickets, [filed("NBF-4")], "the ticket stays made, and is shown with the failure");
  assert.equal(writerOf(writerEnded(running, "w1", { tickets: [] }, 3), "w1")?.failure, undefined, "a run that ends with no failure is done");
});

test("a stopped run keeps the tickets it made, and a finished run dismisses once, while one still under way must be stopped first", () => {
  let queue = markWriterRunning(markWriterStarting(queueWriter(emptyQueue(1), request, 1), "w1", 2), "w1", "ws", "p");
  assert.throws(() => dismissWriter(queue, "w1"), /stop the new-ticket request before you dismiss it/);
  queue = stopWriter(queue, "w1", 4);
  assert.equal(writerOf(queue, "w1")?.failure, "stopped on the board");
  queue = stopWriter(queue, "w1", 5);
  assert.equal(writerOf(queue, "w1")?.finishedAt, 4, "a finished run is not changed by a stop");
  queue = dismissWriter(queue, "w1");
  assert.deepEqual(queue.writers, []);
});

test("A11-420: a run stamped queueAfter keeps its stamp, records how its queueing went as it ends, and a stopped one records that it was not queued", () => {
  const after = { model: "sonnet", effort: "high", plan: true };
  const running = markWriterRunning(markWriterStarting(queueWriter(emptyQueue(1), { ...request, queueAfter: after }, 1), "w1", 2), "w1", "ws", "p");
  assert.deepEqual(writerOf(running, "w1")?.queueAfter, after);
  const ended = writerOf(writerEnded(running, "w1", { tickets: [filed("NBF-4")], afterWriting: { queued: 1 } }, 3), "w1");
  assert.deepEqual([ended?.queueAfter, ended?.afterWriting], [after, { queued: 1 }]);
  assert.deepEqual(writerOf(stopWriter(running, "w1", 4), "w1")?.afterWriting, { notQueued: "Written, but not queued: the request was stopped on the board. They are in the backlog." });
  const plain = markWriterRunning(markWriterStarting(queueWriter(emptyQueue(1), request, 1), "w1", 2), "w1", "ws", "p");
  assert.equal(writerOf(stopWriter(plain, "w1", 4), "w1")?.afterWriting, undefined, "a run that keeps its tickets in the backlog records nothing");
});

test("dismissFinishedWriters removes every finished new-ticket request in one step and leaves runs under way and the board's check runs", () => {
  let queue = emptyQueue(3);
  for (const id of ["w1", "w2", "w3"]) queue = queueWriter(queue, { ...request, id }, 1);
  queue = writerEnded(queue, "w1", { tickets: [filed("NBF-4")] }, 2);
  queue = writerFailed(queue, "w2", "no team", 3);
  const cleared = dismissFinishedWriters(queue);
  assert.deepEqual(cleared.writers?.map((run) => [run.id, run.phase]), [["w3", "queued"]], "a queued run stays; both finished ones, Done and Failed, go");
  assert.equal(dismissFinishedWriters(cleared).writers?.length, 1, "nothing finished: nothing changes");
  assert.deepEqual(dismissFinishedWriters(queue, ["w2"]).writers?.map((run) => run.id), ["w1", "w3"], "only the finished runs named go: w1 is finished and not named, w3 is under way");
  assert.deepEqual(dismissFinishedWriters(queue, ["w3"]).writers?.map((run) => run.id), ["w1", "w2", "w3"], "a run under way is not dismissed even when it is named");
  assert.deepEqual(dismissFinishedWriters(queue, []).writers?.map((run) => run.id), ["w1", "w2", "w3"], "no ids named, none go");
  const check = writerEnded(queueWriter(emptyQueue(1), { ...request, id: "c1", mode: "verify" as never }, 1), "c1", { tickets: [] }, 2);
  assert.deepEqual(dismissFinishedWriters(check).writers?.map((run) => run.id), ["c1"], "a check run of the board is not a notification");
});

test("a writer run round-trips through the queue file with the tickets it filed", () => {
  const path = join(tmpDir("ticket-queue-writers-"), "queue.json");
  const queue = writerEnded(markWriterRunning(markWriterStarting(queueWriter(emptyQueue(2), request, 1), "w1", 2), "w1", "ws", "p"), "w1",
    { tickets: [filed("NBF-1")], failure: "its plan is not attached" }, 3);
  saveQueue(path, queue);
  const loaded = loadQueue(path, 2);
  assert.deepEqual(loaded.writers?.[0].tickets, [filed("NBF-1")]);
  assert.equal(loaded.writers?.[0].failure, "its plan is not attached");
  assert.equal(loadQueue(join(tmpDir("ticket-queue-old-"), "queue.json"), 2).writers, undefined, "a file from before writer runs loads with none");
});

test("HEY-152: the queue file round-trips the record of repository moves, and a file from before it loads with none", () => {
  const path = join(tmpDir("ticket-queue-moves-"), "queue.json");
  const moves = { "a11ign/agent-org": "hey-proxie/atomaut" };
  saveQueue(path, { ...emptyQueue(2), repoMoves: moves });
  assert.deepEqual(loadQueue(path, 2).repoMoves, moves);
  saveQueue(path, emptyQueue(2));
  assert.equal(loadQueue(path, 2).repoMoves, undefined, "a queue that learned none writes none");
});

test("a run an older board left for review is failed, and an older grill run waiting is running again; a run an older board was filing is failed to check the tracker", () => {
  const path = join(tmpDir("ticket-queue-legacy-"), "queue.json");
  const draft = (file: string, status: string, created?: { key: string; url: string; inPick?: boolean }) => ({ id: `d-${file}`, file, status, created,
    draft: { title: file, why: "w", doneWhen: ["d"], notes: null, team: null, project: null, repo: null, goal: null, labels: [], priority: "none", parent: null,
      blocks: [], blockedBy: [], duplicates: [] }, duplicates: [] });
  const old = { entries: [], max: 1, paused: true, writers: [
    { ...request, phase: "finished", queuedAt: 1, finishedAt: 5, drafts: [draft("01-a.json", "pending")], rejected: [] },
    { ...request, id: "w2", phase: "waiting", question: "Which goal?", queuedAt: 1, startedAt: 1, drafts: [], rejected: [] },
    { ...request, id: "w3", phase: "creating", queuedAt: 1, startedAt: 1, drafts: [draft("01-c.json", "created", { key: "NBF-7", url: "u" }), draft("02-d.json", "creating")], rejected: [] },
  ] };
  writeFileSync(path, JSON.stringify(old));
  const loaded = loadQueue(path, 1);
  assert.equal(writerOf(loaded, "w1")?.failure, LEGACY_REVIEW_FAILURE);
  assert.equal(writerStatus(writerOf(loaded, "w1")!), "failed");
  assert.deepEqual(writerOf(loaded, "w1")?.tickets, [], "no ticket is made from a draft left for review");
  assert.equal(writerOf(loaded, "w2")?.phase, "running", "its agent is still in its terminal");
  assert.equal(writerOf(loaded, "w2")?.startedAt, undefined, "and its clock starts again: a grill limit counts from the resume, not from an hours-old start");
  assert.equal(writerOf(loaded, "w3")?.failure, LEGACY_CREATING_FAILURE);
  assert.deepEqual(writerOf(loaded, "w3")?.tickets, [{ key: "NBF-7", url: "u", inPick: true }], "a ticket an older board made is kept, as made, and an absent flag meant in Pick");
});

test("A11-199: a writer run stored before placement existed is read with the placement its form implies, and one that names its placement keeps it", () => {
  const path = join(tmpDir("ticket-queue-placement-"), "queue.json");
  const bare = withoutKeys(request, "placement");
  const stored = (id: string, form: object, placement?: string) => ({ ...bare, id, phase: "queued", queuedAt: 1, form, tickets: [], ...(placement === undefined ? {} : { placement }) });
  writeFileSync(path, JSON.stringify({ entries: [], max: 1, paused: true, writers: [stored("w1", {}), stored("w2", { priority: "high" }), stored("w3", { repo: "a" }, "auto"), stored("w4", {}, "manual")] }));
  const loaded = loadQueue(path, 1);
  assert.deepEqual(["w1", "w2", "w3", "w4"].map((id) => writerOf(loaded, id)?.placement), ["auto", "manual", "auto", "manual"],
    "a run with no placement is auto without choices and manual with them; a stored placement is kept");
});

test("a legacy run that was creating its tickets, with every draft made, ends done: no ticket is left to make (A11-135)", () => {
  const path = join(tmpDir("ticket-queue-legacy-done-"), "queue.json");
  const made = { id: "d-a", file: "01-a.json", status: "created", created: { key: "NBF-8", url: "u" },
    draft: { title: "a", why: "w", doneWhen: ["d"], notes: null, team: null, project: null, repo: null, goal: null, labels: [], priority: "none", parent: null,
      blocks: [], blockedBy: [], duplicates: [] }, duplicates: [] };
  writeFileSync(path, JSON.stringify({ entries: [], max: 1, paused: true, writers: [{ ...request, phase: "creating", queuedAt: 1, startedAt: 1, drafts: [made], rejected: [] }] }));
  const loaded = writerOf(loadQueue(path, 1), "w1");
  assert.deepEqual([loaded?.phase, loaded?.failure, loaded?.tickets.map(({ key }) => key)], ["finished", undefined, ["NBF-8"]]);
});

test("A11-257: the queue holds a ticket with an open decision or an ungrilled screen like any other: its planner settles it", () => {
  const open = { ...ticket("A"), description: "## Acceptance\n\n- Decide whether the list sorts.\n" };
  assert.deepEqual(keys(enqueue(emptyQueue(2), [open], choice, 1)), ["A"]);
  assert.deepEqual(keys(enqueue(emptyQueue(2), [{ ...ticket("B"), description: "**Screen:** yes\n" }], choice, 1)), ["B"]);
});

test("A11-154: a round started on red checks records the head it answers, and the round, its end and a retried round all carry it", () => {
  const queue = feedbackRound(readyToMerge(), "A", "test failed on the head commit", 9, ANSWERED);
  assert.deepEqual([entryOfA(queue).phase, entryOfA(queue).rounds, entryOfA(queue).checkHeads], ["queued", 1, ANSWERED]);
  const running = markRunning(markStarting(queue, "A", 10), "A", "w2", "w2:p1");
  const ended = finish(running, "A", { kind: "reviewed", prs: [pr] }, 11);
  assert.deepEqual(entryOfA(ended).checkHeads, ANSWERED, "a head that stays red after its round is not answered twice");
  const crashed = finish(running, "A", { kind: "crashed", reason: "x" }, 11);
  assert.deepEqual(entryOfA(retry(crashed, "A", 12)).checkHeads, ANSWERED, "a retried round still knows the head");
  assert.deepEqual(entryOfA(respond(ended, "A", 12)).checkHeads, ANSWERED, "so does the round a person asks for");
  assert.equal(entryOfA(feedbackRound(readyToMerge(), "A", "review feedback", 9)).checkHeads, undefined, "a round that answers no check records none");
});

test("A11-154: red checks wake a run that ended needs-human, crashed or with no outcome, as they wake a run Ready to merge, and no other", () => {
  const open = { review: [pr], pullStates: { [pr.url]: "open" } };
  for (const outcome of [{ kind: "needs-human", reason: "which colour?" }, { kind: "crashed", reason: "x" }, { kind: "no-outcome" }, { kind: "wrong-repo", where: "a11ign/control" }] as const) {
    const queue = checkRound(endedWith(outcome, open), "A", "test failed on the head commit", 9, ANSWERED);
    assert.deepEqual([entryOfA(queue).phase, entryOfA(queue).rounds, entryOfA(queue).feedback, entryOfA(queue).checkHeads, entryOfA(queue).session], ["queued", 1, "test failed on the head commit", ANSWERED, "s1"], outcome.kind);
  }
  const parked = checkRound(parkedOn({ kind: "needs-human", reason: "which colour?" }), "A", "test failed on the head commit", 9, ANSWERED);
  assert.deepEqual([entryOfA(parked).phase, entryOfA(parked).workspace], ["queued", undefined], "a parked run's round holds no workspace (the pool closed it)");
  for (const [why, queue] of [
    ["stopped", endedWith({ kind: "stopped" }, open)], ["checked", endedWith({ kind: "checked", reason: "nothing to do" }, open)], ["a draft", endedWith({ kind: "draft-pr", prs: [pr] }, open)],
    ["merged", endedWith({ kind: "needs-human", reason: "x" }, { review: [pr], pullStates: { [pr.url]: "merged" } })],
    ["completed in the tracker", endedWith({ kind: "needs-human", reason: "x" }, { ...open, trackerState: "completed" })], ["live", markRunning(markStarting(enqueue(emptyQueue(3), [ticket("A")], choice, 1), "A", 2), "A", "w1", "w1:p1")],
  ] as const) assert.deepEqual(checkRound(queue, "A", "f", 9, ANSWERED), queue, why);
});

test("A11-154: at the cap on the board's own rounds, red checks hand a run the board does not watch to a person, who answers with Respond to review; a watched one goes to the cap round's deciding agent (A11-495)", () => {
  const open = { review: [pr], pullStates: { [pr.url]: "open" }, rounds: MAX_FEEDBACK_ROUNDS };
  const routed = entryOfA(checkRound(endedWith({ kind: "ready-pr", prs: [pr] }, open), "A", "test failed on the head commit", 9, ANSWERED));
  assert.deepEqual([routed.phase, routed.rounds, routed.handedBack, routed.capRound], ["queued", MAX_FEEDBACK_ROUNDS, undefined, { latest: "test failed on the head commit" }], "ready-pr: the deciding agent's round");
  for (const outcome of [{ kind: "needs-human", reason: "x" }, { kind: "crashed", reason: "x" }] as const) {
    const handed = checkRound(endedWith(outcome, open), "A", "test failed on the head commit", 9, ANSWERED);
    assert.deepEqual([entryOfA(handed).phase, entryOfA(handed).rounds, entryOfA(handed).checkHeads], ["finished", MAX_FEEDBACK_ROUNDS, ANSWERED], `${outcome.kind}: no round, and the head is answered`);
    assert.match(entryOfA(handed).handedBack ?? "", /board answered 3 rounds on its own and stopped\. Respond to review starts another\. The latest: test failed on the head commit/, outcome.kind);
    assert.equal(runStatus(entryOfA(handed)), "needs-you", `${outcome.kind}: reads Needs you`);
    const asked = entryOfA(respond(handed, "A", 10));
    assert.deepEqual([asked.phase, asked.rounds, asked.handedBack, asked.asked], ["queued", undefined, undefined, true], `${outcome.kind}: Respond starts the count again`);
  }
  assert.equal(entryOfA(conflictRound(endedWith({ kind: "needs-human", reason: "x" }, open), "A", "a conflict line", 9, ON_PR)).handedBack, undefined, "a conflict alone still hands nothing back");
});

test("A11-154: what a rerun or a name for a person records is kept for the finished run only", () => {
  const heads = { [pr.url]: { head: "h1", step: "rerun" as const, note: "Reran test on h1: a runner was lost" } };
  assert.deepEqual(entryOfA(recordCheckHeads(readyToMerge(), "A", heads)).checkHeads, heads);
  const running = markRunning(markStarting(enqueue(emptyQueue(3), [ticket("A")], choice, 1), "A", 2), "A", "w1", "w1:p1");
  assert.deepEqual(recordCheckHeads(running, "A", heads), running, "a run that is not finished records none");
});

test("HEY-194: what a pass made is merged into a finished run and into a queued review round, and nothing else", () => {
  const other = "https://github.com/o/r/pull/9";
  const kept = { head: "h0", step: "rerun" as const, note: "kept" };
  const made = { head: "h1", step: "rerun" as const, note: "made" };
  const keptQueue = { head: "h0", step: "asked" as const, removals: 0, armAskedAt: 5 };
  const madeQueue = { head: "h1", step: "asked" as const, removals: 0, armAskedAt: 9 };
  const holding = (fields: Record<string, unknown>) => readyToMerge({ checkHeads: { [other]: kept }, queueHeads: { [other]: keptQueue }, ...fields });
  const finished = holding({});
  const round = respond(finished, "A", 9);
  assert.equal(entryOfA(round).phase, "queued", "POSITIVE CONTROL: Respond hands the finished run a round");
  for (const [name, queue] of [["a finished run", finished], ["a queued review round", round]] as const) {
    assert.deepEqual(entryOfA(keepCheckHeads(queue, "A", { [pr.url]: made })).checkHeads, { [other]: kept, [pr.url]: made }, `${name}: checks merged, the URL it held kept`);
    assert.deepEqual(entryOfA(keepQueueHeads(queue, "A", { [pr.url]: madeQueue })).queueHeads, { [other]: keptQueue, [pr.url]: madeQueue }, `${name}: queue heads merged, the URL it held kept`);
  }
  assert.deepEqual(entryOfA(keepCheckHeads(finished, "A", { [other]: made })).checkHeads, { [other]: made }, "a URL the pass made replaces the one the entry held");
  const fresh = enqueue(emptyQueue(3), [ticket("A")], choice, 1);
  assert.equal(entryOfA(fresh).review, undefined);
  assert.deepEqual(keepCheckHeads(fresh, "A", { [pr.url]: made }), fresh, "a queued entry that is no review round is left as it is");
  assert.deepEqual(keepQueueHeads(fresh, "A", { [pr.url]: madeQueue }), fresh, "and so are its queue heads");
  const running = markRunning(markStarting(enqueue(emptyQueue(3), [ticket("A")], choice, 1), "A", 2), "A", "w1", "w1:p1");
  assert.deepEqual(keepCheckHeads(running, "A", { [pr.url]: made }), running, "a run that is working holds none");
});

test("A11-154: a queued round a working Talk session holds back is not started and holds no slot, and is started once the hold is lifted", () => {
  const round = respond(readyToMerge(), "A", 9);
  const resumed = resumeQueue(round);
  assert.ok(nextStarts(resumed, 1, 8).some((e) => e.ticket.key === "A"), "POSITIVE CONTROL: with no hold it starts");
  const held = holdForSession(resumed, "A", "Waits for the Talk session in w3 to end");
  assert.equal(entryOfA(held).sessionWait, "Waits for the Talk session in w3 to end");
  assert.ok(!nextStarts(held, 1, 8).some((e) => e.ticket.key === "A"), "it waits");
  const ahead = (queue: Queue): Queue => ({ ...queue, max: 1, entries: [entryOfA(queue), ...queue.entries.filter((e) => e.ticket.key !== "A")] });
  assert.deepEqual(nextStarts(ahead(resumed), 1, 8).map((e) => e.ticket.key), ["A"], "POSITIVE CONTROL: first in the queue and free, it takes the one slot");
  assert.deepEqual(nextStarts(ahead(held), 1, 8).map((e) => e.ticket.key), ["B"], "held, it takes no slot another run could use");
  const released = holdForSession(held, "A", undefined);
  assert.equal(entryOfA(released).sessionWait, undefined);
  assert.ok(nextStarts(released, 1, 8).some((e) => e.ticket.key === "A"), "and starts once the hold is lifted");
  const closed = holdForSession(released, "A", undefined, "Closed the Talk session in w3 before this round");
  assert.equal(entryOfA(closed).sessionNote, "Closed the Talk session in w3 before this round");
  assert.equal(entryOfA(holdForSession(closed, "A", undefined)).sessionNote, "Closed the Talk session in w3 before this round", "a pass that closes nothing keeps what an earlier one said");
  const started = markStarting(holdForSession(resumed, "A", "Waits for the Talk session in w3 to end"), "A", 30);
  assert.deepEqual([entryOfA(started).sessionWait, entryOfA(started).phase], [undefined, "starting"], "a run that starts holds no wait");
  const ended = finish(markRunning(markStarting(closed, "A", 30), "A", "w4", "w4:p1"), "A", { kind: "reviewed", prs: [pr] }, 31);
  assert.equal(entryOfA(ended).sessionNote, undefined, "the note is the round's, and goes when it ends");
  const finished = readyToMerge();
  assert.deepEqual(holdForSession(finished, "A", "x"), finished, "a run that is not queued is left alone");
});

test("A11-154: a hand-back goes when the run is answered in its terminal and ends again, and Respond is refused on a run that concluded or was stopped", () => {
  const handed = checkRound(parkedOn({ kind: "needs-human", reason: "which colour?" }, { rounds: MAX_FEEDBACK_ROUNDS }), "A", "test failed", 9, ANSWERED);
  assert.match(entryOfA(handed).handedBack ?? "", /keep getting feedback/);
  const resumed = markResumed(handed, "A");
  assert.deepEqual([entryOfA(resumed).phase, entryOfA(resumed).handedBack], ["running", undefined], "the person answered the agent: the hand-back is spent");
  const ended = finish(resumed, "A", { kind: "ready-pr", prs: [pr] }, 20);
  assert.deepEqual([entryOfA(ended).handedBack, runStatus(entryOfA(ended))], [undefined, "awaiting-review"], "so the run reads what it ended on");
  const open = { review: [pr], pullStates: { [pr.url]: "open" } };
  assert.throws(() => respond(endedWith({ kind: "checked", reason: "nothing to do" }, open), "A", 9), /A concluded \(checked\): there is nothing for a worker to answer/);
  assert.throws(() => respond(endedWith({ kind: "stopped" }, open), "A", 9), /A was stopped/);
});

test("A11-168: queueNextStep appends the merged step and its pull requests, and drops partial, session, outcome, pull states and movedFrom", () => {
  const finished = mergedPartial("step 1 of 2: the rest");
  const [next] = queueNextStep(finished, "A", { step: 1, of: 2, prs: [FIRST_STEP_PR] }, 50).entries;
  assert.deepEqual(next.steps, [{ step: 1, of: 2, prs: [FIRST_STEP_PR] }]);
  assert.deepEqual([next.phase, next.queuedAt, next.ticket.key, next.model, next.effort, next.planned, next.paths, next.plannedRepo, next.projectRepo],
    ["queued", 50, "A", "opus", "high", true, ["atomaut:src/a.ts"], "agent-org", "agent-org"], "the ticket, model, effort, plan paths and repositories are kept");
  for (const dropped of ["session", "outcome", "partial", "pullStates", "movedFrom", "plan", "review", "trackerState", "finishedAt", "startedAt", "workspace"] as const) assert.equal(next[dropped], undefined, dropped);
  const [second] = queueNextStep(mergedPartial("step 2 of 3", { steps: next.steps }), "A", { step: 2, of: 3, prs: [SECOND_STEP_PR] }, 60).entries;
  assert.deepEqual(second.steps?.map(({ step }) => step), [1, 2], "a later step is appended after the earlier one");
});

test("A11-175: recordPaths records the step sections' paths beside the plan's, replaces them when the plan is read again, and leaves a run that has started as it is", () => {
  const queued = resumeQueue(enqueue(emptyQueue(2), [ticket("A"), ticket("B")], choice, 1));
  const read = recordPaths(queued, new Map([["A", ["atomaut:src/a.ts", "atomaut:src/b/"]], ["B", ["atomaut:src/"]]]), new Map<string, Record<string, readonly string[]>>([["A", STEP_PATHS], ["B", {}]]));
  assert.deepEqual(read.entries.map((entry) => [entry.paths, entry.stepPaths]), [[["atomaut:src/a.ts", "atomaut:src/b/"], STEP_PATHS], [["atomaut:src/"], undefined]], "a plan whose steps list no paths records none");
  const again = recordPaths(read, new Map([["A", ["atomaut:src/a.ts"]]]), new Map());
  assert.equal(again.entries[0].stepPaths, undefined, "a plan read again that has none drops what was recorded");
  assert.deepEqual(recordPaths(queued, new Map([["A", ["atomaut:src/a.ts"]]])).entries[0].stepPaths, undefined, "and callers that read no step sections record none");
  const started = markStarting(read, "A", 5);
  assert.deepEqual(recordPaths(started, new Map([["A", ["atomaut:x/"]]]), new Map([["A", { "1": ["atomaut:x/"] }]])).entries.find((entry) => entry.ticket.key === "A")?.stepPaths, STEP_PATHS, "a run that has started keeps what it started with");
});

test("A11-175: a queued run whose plan is written again drops the paths of its steps with the plan's paths", () => {
  const queued = recordPaths(resumeQueue(enqueue(emptyQueue(1), [ticket("A")], choice, 1)), new Map([["A", ["atomaut:src/a.ts"]]]), new Map([["A", STEP_PATHS]]));
  assert.deepEqual(queued.entries[0].stepPaths, STEP_PATHS);
  const [again] = replan(queued, "A", { model: "opus", effort: "max" }, [], undefined).entries;
  assert.deepEqual([again.paths, again.stepPaths], [undefined, undefined]);
});

test("A11-175: the next step's run carries the step sections' paths with the plan's, and so does a review round, a talk session and a retried review", () => {
  const finished = mergedPartial("step 1 of 2: the rest", { stepPaths: STEP_PATHS });
  const [next] = queueNextStep(finished, "A", { step: 1, of: 2, prs: [FIRST_STEP_PR] }, 50).entries;
  assert.deepEqual(next.stepPaths, STEP_PATHS, "the next step is queued with every step's paths, and reads its own from them");
  assert.deepEqual(queueNextStep(mergedPartial("step 1 of 2"), "A", { step: 1, of: 2, prs: [FIRST_STEP_PR] }, 50).entries[0].stepPaths, undefined, "a plan with none carries none");
  const asked = finish(markRunning(markStarting({ ...emptyQueue(1), entries: [next] }, "A", 51), "A", "w1", "w1:p1"), "A", { kind: "draft-pr", prs: [{ repo: "agent-org", url: SECOND_STEP_PR }], partial: "step 2 of 2" }, 70);
  const withSession = { ...asked, entries: [{ ...asked.entries[0], session: "s-2" }] };
  assert.deepEqual(approve(withSession, "A", 80).entries[0].stepPaths, STEP_PATHS, "a review round carries them");
  assert.deepEqual(talk(withSession, "A", 90).entries[0].stepPaths, STEP_PATHS, "a talk session carries them");
  const reviewing = { ...withSession, entries: [{ ...approve(withSession, "A", 80).entries[0], phase: "finished" as const, outcome: { kind: "crashed", reason: "boom" } as Outcome }] };
  assert.deepEqual(retry(reviewing, "A", 100).entries[0].stepPaths, STEP_PATHS, "a retried review round keeps them");
});

test("A11-168: a queued next step keeps its steps through a review round, a talk session and a retry, so each knows which step it is", () => {
  const [next] = queueNextStep(mergedPartial("step 1 of 3"), "A", { step: 1, of: 3, prs: [FIRST_STEP_PR] }, 50).entries;
  const crashed = finish(markRunning(markStarting({ ...emptyQueue(1), entries: [next] }, "A", 51), "A", "w1", "w1:p1"), "A", { kind: "crashed", reason: "boom" }, 52);
  assert.deepEqual(retry(crashed, "A", 60).entries[0].steps, next.steps, "a retried step is still that step");
  const asked = finish({ ...crashed, entries: [{ ...crashed.entries[0], session: "s-2" }] }, "A", { kind: "draft-pr", prs: [{ repo: "agent-org", url: SECOND_STEP_PR }], partial: "step 2 of 3" }, 70);
  assert.deepEqual(approve(asked, "A", 80).entries[0].steps, next.steps, "a review round carries them");
});

test("A11-168: a finished run whose partial pull request merged is due its next step, paired with the step it finished and the pull requests that merged", () => {
  const due = nextStepRuns(mergedPartial("step 1 of 9 of the plan"));
  assert.deepEqual(due.map(({ entry, step }) => [entry.ticket.key, step]), [["A", { step: 1, of: 9, prs: [FIRST_STEP_PR] }]]);
  const queue = queueNextStep(mergedPartial("step 1 of 9 of the plan"), "A", due[0].step, 70);
  assert.deepEqual(queue.entries.map((e) => [e.phase, e.steps?.length]), [["queued", 1]]);
  assert.deepEqual(nextStepRuns(queue), [], "a queued run is not due again");
});

test("A11-168: no next step is due for a run with no declaration, an unmerged or closed pull request, a settled ticket, a parked workspace, or a declaration that moves nowhere", () => {
  assert.deepEqual(nextStepRuns(mergedPartial("step 1 of 9", { partial: undefined })), [], "no declaration: the pull request completes the ticket");
  assert.deepEqual(nextStepRuns(recordPullStates(mergedPartial("step 1 of 9"), new Map([["A", { [FIRST_STEP_PR]: "open" as const }]]))), [], "still open");
  assert.deepEqual(nextStepRuns(recordPullStates(mergedPartial("step 1 of 9"), new Map([["A", { [FIRST_STEP_PR]: "closed" as const }]]))), [], "closed unmerged");
  assert.deepEqual(nextStepRuns(mergedPartial("step 1 of 9", { trackerState: "completed" })), [], "the tracker finished the ticket");
  assert.deepEqual(nextStepRuns(mergedPartial("step 1 of 9", { workspace: "w1", pane: "w1:p1" })), [], "its workspace is still open");
  for (const partial of ["the settings page", "step 9 of 9", "step 1 of 9"]) {
    const steps = partial === "step 1 of 9" ? [{ step: 1, of: 9, prs: [SECOND_STEP_PR] }] : undefined;
    assert.deepEqual(nextStepRuns(mergedPartial(partial, { steps })), [], partial);
  }
});

test("A11-181: no next step is due, and no plan is counted, for a partial run whose merged bodies the board has not read yet", () => {
  assert.deepEqual(nextStepRuns(mergedPartial("step 1 of 9", { declared: undefined })), [], "the outcome's words are not acted on before the pull request's are read");
  assert.deepEqual(planStepsUnread(mergedPartial("the identity work", { declared: undefined })), []);
  assert.equal(nextStepRuns(mergedPartial("step 1 of 9")).length, 1, "and once read, it is due");
});

test("A11-168: a merged partial run is not Completed: it needs a person while nothing is queued for it, and a queued entry is untouched by queueNextStep unless finished", () => {
  const [entry] = mergedPartial("the settings page").entries;
  assert.equal(runStatus(entry), "needs-you");
  assert.equal(runStatus({ ...entry, partial: undefined }), "completed", "a pull request with no declaration still completes the run");
  const queued = queueNextStep(queuedA(), "A", { step: 1, of: 2, prs: [FIRST_STEP_PR] }, 5);
  assert.deepEqual(queued.entries.map((e) => e.steps), [undefined]);
});
