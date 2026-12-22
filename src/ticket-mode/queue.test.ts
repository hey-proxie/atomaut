// no-token: gh -- pure transitions, and one file in a temporary directory
import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { tmpDir } from "../lib/tmp-fixture.ts";
import { isParked } from "./board-view/pull-status-and-notes.ts";
import { recordBlockerDeclared } from "./queue/queue-ticket-text.ts";
import {
  amend, enqueue, isLive, leaveBatch, clearEdit, clearMove, recordMove, PLAN_BATCH_MAX, remove,
  retry, type Queue,
} from "./queue/queue-entries-and-outcomes.ts";
import {
  approve, conflictRound, respond, batchPlanDone, feedbackRound, MAX_FEEDBACK_ROUNDS,
  publishFailed, queuePublish, finish, markResumed, markRunning, markStarting, observe, park,
  recordBlockers, recordRepos, planDone, recordPullStates, recordTrackerStates, setMax,
  pauseQueue, resumeQueue, unpark, unreadBlockerKeys, unsettledKeys, completableRuns,
} from "./queue/queue-transitions.ts";
import { emptyQueue, loadQueue, nextStarts, saveQueue } from "./queue.ts";
import { moveOutcomeHeads, recordOutcomeBlocks, recordOutcomeHeads, recordPullHeads } from "./queue/queue-pull-heads.ts";
import type { Blocker } from "./source.ts";
import {
  ON_PR, batched, choice, endedWith, entryOfA, keys, parkedOn, planChoice, pr, queuedA,
  readyToMerge, ticket,
} from "./queue.test.support.ts";

test("enqueue adds what you selected, in order, once each, with no repository until the worker chooses", () => {
  let queue = enqueue(emptyQueue(3), [ticket("A"), ticket("B")], choice, 1);
  queue = enqueue(queue, [ticket("B"), ticket("C")], { ...choice, model: "sonnet" }, 2);
  assert.deepEqual(keys(queue), ["A", "B", "C"]);
  assert.equal(queue.entries[1].model, "opus", "B kept the choice it was first queued with");
  assert.deepEqual(queue.entries.map((e) => e.repos), [[], [], []]);
});

test("a ticket queued to be planned first carries the planning model and effort, and the others do not", () => {
  const queue = enqueue(emptyQueue(3), [ticket("A"), ticket("B")], { model: "sonnet", effort: "high" }, 1, { keys: new Set(["A"]), choice: planChoice });
  assert.deepEqual(queue.entries[0].plan, planChoice);
  assert.deepEqual([queue.entries[0].model, queue.entries[0].effort], ["sonnet", "high"], "it is worked on the run's own choice once planned");
  assert.equal(queue.entries[1].plan, undefined);
});

test("once its plan is attached, a planned ticket is queued again where it was, to be worked, with nothing left of its planning run", () => {
  let queue = enqueue(emptyQueue(3), [ticket("A"), ticket("B")], choice, 1, { keys: new Set(["A"]), choice: planChoice });
  queue = markRunning(markStarting(queue, "A", 2), "A", "w1", "w1:p1");
  queue = planDone(observe(queue, "A", "working"), "A");
  const [first] = queue.entries;
  assert.deepEqual(keys(queue), ["A", "B"]);
  assert.deepEqual({ phase: first.phase, plan: first.plan, planned: first.planned, workspace: first.workspace, pane: first.pane, startedAt: first.startedAt, seenWorking: first.seenWorking, queuedAt: first.queuedAt },
    { phase: "queued", plan: undefined, planned: true, workspace: undefined, pane: undefined, startedAt: undefined, seenWorking: undefined, queuedAt: 1 });
  assert.deepEqual(nextStarts(resumeQueue(queue), 0, 4).map((e) => e.ticket.key), ["A", "B"], "it starts in its old place");
});

test("a retried planning run plans again, and a retried planned run keeps its mark", () => {
  let queue = enqueue(emptyQueue(3), [ticket("A")], choice, 1, { keys: new Set(["A"]), choice: planChoice });
  queue = retry(finish(markStarting(queue, "A", 2), "A", { kind: "crashed", reason: "herdr refused" }, 3), "A", 4);
  assert.deepEqual(queue.entries[0].plan, planChoice);
  queue = planDone(queue, "A");
  queue = retry(finish(markStarting(queue, "A", 5), "A", { kind: "crashed", reason: "herdr refused" }, 6), "A", 7);
  assert.deepEqual([queue.entries[0].plan, queue.entries[0].planned], [undefined, true]);
});

test("the tickets one press of Queue plans first are one batch, of 8 at most in queue order, and a run of one is no batch", () => {
  const tickets = Array.from({ length: 10 }, (_, i) => ticket(`T${i + 1}`));
  let queue = enqueue(emptyQueue(3), [ticket("OLD")], choice, 1, { keys: new Set(["OLD"]), ...batched });
  queue = enqueue(queue, [ticket("OLD"), ...tickets, ticket("WORK")], choice, 2, { keys: new Set(["OLD", ...tickets.map((t) => t.key)]), ...batched });
  const batchOf = (key: string) => queue.entries.find((e) => e.ticket.key === key)!.batch;
  assert.equal(PLAN_BATCH_MAX, 8);
  assert.deepEqual(tickets.slice(0, 8).map((t) => batchOf(t.key)), Array(8).fill("b2-0"), "the first 8, in queue order");
  assert.deepEqual(tickets.slice(8).map((t) => batchOf(t.key)), ["b2-1", "b2-1"], "the rest are the next run");
  assert.equal(batchOf("OLD"), undefined, "a ticket queued at another time, alone, is never batched with them");
  assert.equal(batchOf("WORK"), undefined, "a ticket not planned first is in no batch");
  const nine = enqueue(emptyQueue(3), tickets.slice(0, 9), choice, 3, { keys: new Set(tickets.map((t) => t.key)), ...batched });
  assert.equal(nine.entries[8].batch, undefined, "the ninth of nine is planned alone");
  const alone = enqueue(emptyQueue(3), tickets.slice(0, 2), choice, 4, { keys: new Set(["T1", "T2"]), choice: planChoice });
  assert.deepEqual(alone.entries.map((e) => e.batch), [undefined, undefined], "a planner that does not batch plans each alone");
});

test("a batch is one run: its tickets take one slot between them, starting or running, and a full queue starts none of a new batch", () => {
  const plan = { keys: new Set(["A", "B", "C"]), ...batched };
  let queue = resumeQueue(enqueue(emptyQueue(1), [ticket("A"), ticket("B"), ticket("C"), ticket("D")], choice, 1, plan));
  assert.deepEqual(nextStarts(queue, 0, 14).map((e) => e.ticket.key), ["A", "B", "C"], "one slot holds the whole batch, and D waits");
  queue = setMax(markStarting(markStarting(queue, "A", 2), "B", 2), 3);
  assert.deepEqual(nextStarts(queue, 0, 14).map((e) => e.ticket.key), ["C", "D"], "two tickets of a starting batch take one slot of three, and C, left behind, takes one of its own");
  queue = ["A", "B"].reduce((q, key) => markRunning(q, key, "w1", "w1:p1"), queue);
  assert.deepEqual(nextStarts(setMax(queue, 1), 0, 14), [], "a running batch fills the only slot");
});

test("A11-77: a batch's planned ticket keeps the blockers its planner said to wait on to merge, nextStarts holds it until they merge, and a retry drops them", () => {
  const plan = { keys: new Set(["A", "B", "C"]), ...batched };
  const pull = "https://github.com/acme/nbl-ui-netbox/pull/12";
  const open: Blocker = { key: "A", state: "started", status: "In Review", branch: "a", pulls: { [pull]: "open" } };
  const merged: Blocker = { ...open, pulls: { [pull]: "merged" } };
  const at = (q: Queue, key: string) => q.entries.find((e) => e.ticket.key === key)!;
  let queue = enqueue({ ...emptyQueue(3), paused: false }, [ticket("A"), ticket("B"), ticket("C")], choice, 1, plan);
  queue = batchPlanDone(queue, "B", "nbl-ui-netbox", ["A"]);
  queue = batchPlanDone(queue, "C", "nbl-ui-netbox");
  assert.deepEqual([at(queue, "B").waitMerged, at(queue, "C").waitMerged], [["A"], undefined], "set only when the planner named one to wait on");
  assert.equal(at(queue, "B").plannedRepo, "nbl-ui-netbox");
  queue = recordBlockers(queue, new Map([["B", [open]]]));
  assert.deepEqual(nextStarts(queue, 0, 14).map((e) => e.ticket.key), ["A", "C"], "B holds no slot while its blocker's pull request is open, though both are in one repository");
  queue = recordBlockers(queue, new Map([["B", [merged]]]));
  assert.deepEqual(nextStarts(queue, 0, 14).map((e) => e.ticket.key), ["A", "C"], "its merged pull request is not read yet (A11-206)");
  queue = recordBlockerDeclared(queue, "B", pull, { kind: "none" });
  assert.deepEqual(nextStarts(queue, 0, 14).map((e) => e.ticket.key), ["A", "C"], "A is still queued, so its merged pull request does not let B go (A11-206)");
  queue = finish(queue, "A", { kind: "ready-pr", prs: [] }, 2);
  // B and C name one repository and no file (A11-374): each claims all of it, so C waits for B to push a branch it can stack on, in a pass of its own.
  assert.deepEqual(nextStarts(queue, 0, 14).map((e) => e.ticket.key), ["B"], "once A's run has ended, its pull request has merged and been read, B starts, and C waits to stack on it");
  const retried = retry(finish(queue, "B", { kind: "crashed", reason: "gone" }, 3), "B", 4);
  assert.deepEqual([at(retried, "B").plannedRepo, at(retried, "B").waitMerged], [undefined, undefined], "a retried run has no planned repository, so it has no mark either");
});

test("A11-497: a run whose only blocker is canceled starts, and so does one whose only blocker is a duplicate", () => {
  for (const state of ["canceled", "duplicate"]) {
    const gone: Blocker = { key: "LIB-1", state, status: state, branch: "lib-1", head: "b".repeat(40), pulls: { "https://github.com/acme/app/pull/3": "open" } };
    const queue = recordBlockers({ ...enqueue(emptyQueue(2), [ticket("A")], choice, 1), paused: false }, new Map([["A", [gone]]]));
    assert.deepEqual(nextStarts(queue, 0, 14).map((e) => e.ticket.key), ["A"], `its ${state} blocker will never finish, so nothing holds the run`);
    const held = recordBlockers(queue, new Map([["A", [gone, { key: "LIB-2", state: "started", status: "In Progress", pulls: {} }]]]));
    assert.deepEqual(nextStarts(held, 0, 14), [], `a ${state} blocker beside one that may still finish: the other still holds it`);
  }
});

test("a ticket of a batch leaves it when it starts alone, when its plan is attached, and when it is retried", () => {
  const plan = { keys: new Set(["A", "B"]), ...batched };
  let queue = enqueue(emptyQueue(3), [ticket("A"), ticket("B")], choice, 1, plan);
  assert.deepEqual([leaveBatch(queue, "A").entries[0].batch, leaveBatch(queue, "A").entries[1].batch], [undefined, "b1-0"]);
  queue = recordBlockers(queue, new Map([["A", []], ["B", []]]));
  queue = ["A", "B"].reduce((q, key) => markRunning(markStarting(q, key, 2), key, "w1", "w1:p1"), queue);
  const done = batchPlanDone(queue, "A", "nbl-ui-netbox");
  const [first] = done.entries;
  assert.deepEqual({ phase: first.phase, batch: first.batch, plan: first.plan, planned: first.planned, plannedRepo: first.plannedRepo, blockers: first.blockers },
    { phase: "queued", batch: undefined, plan: undefined, planned: true, plannedRepo: "nbl-ui-netbox", blockers: undefined });
  assert.deepEqual(unreadBlockerKeys(done), ["A"], "its blockers are read again, since its batch's order was just recorded");
  assert.equal(batchPlanDone(queue, "B", null).entries[1].plannedRepo, null, "a ticket the planner named no repository for records none");
  const retried = retry(finish(queue, "B", { kind: "crashed", reason: "gone" }, 3), "B", 4).entries.find((e) => e.ticket.key === "B")!;
  assert.deepEqual([retried.batch, retried.plan], [undefined, planChoice], "a retried ticket of a batch is planned again, alone");
});

test("a retried review round goes on with its run's outcome record, and a retried first run starts a fresh one (A11-430)", () => {
  const replaceEntry = (queue: Queue, fields: Partial<Queue["entries"][number]>): Queue => ({ ...queue, entries: queue.entries.map((entry) => ({ ...entry, ...fields })) });
  const outcomeRun = { since: 2, rounds: [{ startedAt: 2, endedAt: 3, outcome: "ready-pr" }] };
  const started = markRunning(markStarting(enqueue(emptyQueue(1), [ticket("A")], choice, 1), "A", 2), "A", "w1", "w1:p1");
  const first = finish(started, "A", { kind: "crashed", reason: "gone" }, 3, { session: "s1", outcomeRun });
  assert.equal(retry(first, "A", 4).entries[0].outcomeRun, undefined, "a fresh worker is a fresh run");
  const review = finish(replaceEntry(started, { review: [{ repo: "r", url: "https://github.com/x/r/pull/1" }] }), "A", { kind: "crashed", reason: "gone" }, 3, { session: "s1", outcomeRun });
  assert.deepEqual(retry(review, "A", 4).entries[0].outcomeRun, outcomeRun, "the round resumes the same session, so its record goes on and its earlier turns are not counted again");
});

test("the repositories a worker made worktrees in are recorded on its entry", () => {
  const queue = recordRepos(enqueue(emptyQueue(1), [ticket("A")], choice, 1), "A", ["nbl-ui-netbox", "nbl-ui-platform-libs"]);
  assert.deepEqual(queue.entries[0].repos, ["nbl-ui-netbox", "nbl-ui-platform-libs"], "a ticket can land in several");
});

test("amend and remove touch a queued entry only", () => {
  let queue = enqueue(emptyQueue(3), [ticket("A"), ticket("B")], choice, 1);
  queue = markStarting(queue, "A", 2);
  queue = amend(amend(queue, "A", { model: "sonnet" }), "B", { model: "sonnet", effort: "max" });
  assert.equal(queue.entries[0].model, "opus", "A started with opus and keeps it");
  assert.deepEqual([queue.entries[1].model, queue.entries[1].effort], ["sonnet", "max"]);
  assert.deepEqual(keys(remove(remove(queue, "A"), "B")), ["A"], "a started entry is not removed");
});

test("a new queue is paused, and nothing starts until it is started; pausing again stops new starts", () => {
  let queue = queuedA();
  assert.equal(queue.paused, true, "queueing is never also starting");
  assert.deepEqual(nextStarts(queue, 0, 14), []);
  queue = resumeQueue(queue);
  assert.deepEqual(nextStarts(queue, 0, 14).map((e) => e.ticket.key), ["A"]);
  assert.deepEqual(nextStarts(pauseQueue(queue), 0, 14), []);
});

test("nextStarts fills free slots in queue order, counts starting and running alike, and starts nothing past the host's cores", () => {
  let queue = resumeQueue(enqueue(emptyQueue(2), [ticket("A"), ticket("B"), ticket("C")], choice, 1));
  assert.deepEqual(nextStarts(queue, 1, 14).map((e) => e.ticket.key), ["A", "B"]);
  queue = markStarting(queue, "A", 2);
  assert.deepEqual(nextStarts(queue, 1, 14).map((e) => e.ticket.key), ["B"]);
  queue = markRunning(markStarting(queue, "B", 3), "B", "w2", "w2:p1");
  assert.deepEqual(nextStarts(queue, 1, 14), [], "both slots are taken");
  queue = setMax(queue, 3);
  assert.deepEqual(nextStarts(queue, 14, 14).map((e) => e.ticket.key), ["C"], "exactly equal to the cores does not refuse");
  assert.deepEqual(nextStarts(queue, 14.01, 14), [], "past them it does");
  assert.throws(() => setMax(queue, 0), /1 or more/);
});

test("nextStarts passes over a run waiting on a blocker, which holds no slot, and starts it once the blocker is done", () => {
  const blockedBy = (state: string) => new Map([["A", [{ key: "LIB-1", state, status: state, pulls: {} }]], ["B", []]]);
  let queue = resumeQueue(enqueue(emptyQueue(1), [ticket("A"), ticket("B")], choice, 1));
  assert.deepEqual(unreadBlockerKeys(queue), ["A", "B"], "nothing read yet");
  queue = recordBlockers(queue, blockedBy("started"));
  assert.deepEqual(unreadBlockerKeys(queue), []);
  assert.deepEqual(nextStarts(queue, 0, 14).map((e) => e.ticket.key), ["B"], "B starts first though it was queued after A");
  queue = recordBlockers(queue, blockedBy("completed"));
  assert.deepEqual(nextStarts(queue, 0, 14).map((e) => e.ticket.key), ["A"]);
  const started = recordBlockers(markStarting(queue, "A", 2), blockedBy("started"));
  assert.deepEqual(started.entries[0].blockers, [{ key: "LIB-1", state: "completed", status: "completed", pulls: {} }], "a run that has started keeps what it started with");
});

test("observe marks working, and a status that is none of the four ordinary ones as waiting on a person", () => {
  let queue = markRunning(markStarting(enqueue(emptyQueue(1), [ticket("A")], choice, 1), "A", 2), "A", "w1", "w1:p1");
  queue = observe(queue, "A", "idle");
  assert.equal(queue.entries[0].seenWorking, false, "idle before the first prompt is taken is not a finished turn");
  queue = observe(observe(queue, "A", "working"), "A", "idle");
  assert.equal(queue.entries[0].seenWorking, true);
  assert.equal(observe(queue, "A", "blocked").entries[0].waiting, true);
  assert.equal(observe(queue, "A", "working").entries[0].waiting, false);
});

test("retry puts a finished entry back at the end, except a draft pull request, which is the result", () => {
  let queue = enqueue(emptyQueue(3), [ticket("A"), ticket("B"), ticket("C")], choice, 1);
  queue = finish(queue, "A", { kind: "crashed", reason: "x" }, 5);
  queue = finish(queue, "B", { kind: "draft-pr", prs: [{ repo: "nbl-ui-netbox", url: "u" }] }, 5);
  queue = retry(retry(queue, "A", 9), "B", 9);
  assert.deepEqual(keys(queue), ["B", "C", "A"]);
  assert.deepEqual([queue.entries[2].phase, queue.entries[2].outcome, queue.entries[2].queuedAt], ["queued", undefined, 9]);
  assert.equal(queue.entries[0].phase, "finished");
});

test("the queue file round-trips, and a missing one is an empty queue", () => {
  const path = join(tmpDir("ticket-queue-"), "tickets", "queue.json");
  assert.deepEqual(loadQueue(path, 4), emptyQueue(4));
  const queue = queuedA();
  saveQueue(path, queue);
  assert.deepEqual(loadQueue(path, 9), queue, "the saved max wins over the default");
  saveQueue(path, resumeQueue(queue));
  assert.equal(loadQueue(path, 9).paused, false, "a started queue stays started across a restart of the board");
});

test("finished runs are read from the tracker until it settles their ticket, and a live run never is", () => {
  let queue: Queue = enqueue(emptyQueue(3), [ticket("NBF-1"), ticket("NBF-2"), ticket("NBF-3")], { model: "opus", effort: "high" }, 0);
  queue = finish(queue, "NBF-1", { kind: "draft-pr", prs: [] }, 5);
  queue = finish(queue, "NBF-2", { kind: "needs-human", reason: "r" }, 5);
  assert.deepEqual(unsettledKeys(queue), ["NBF-1", "NBF-2"], "NBF-3 is still queued");
  queue = recordTrackerStates(queue, new Map([["NBF-1", "completed"], ["NBF-2", "started"], ["NBF-3", "completed"]]));
  assert.equal(queue.entries.find((e) => e.ticket.key === "NBF-1")!.trackerState, "completed");
  assert.equal(queue.entries.find((e) => e.ticket.key === "NBF-3")!.trackerState, undefined, "a queued run takes no tracker state");
  assert.deepEqual(unsettledKeys(queue), ["NBF-2"], "a completed ticket is not asked about again");
});

test("a finished run records its pull requests' states, and one they settle is not asked about again", () => {
  const url = "https://github.com/netboxlabs/nbl-ui-platform-libs/pull/775";
  let queue: Queue = enqueue(emptyQueue(3), [ticket("NBF-1"), ticket("NBF-2")], { model: "opus", effort: "high" }, 0);
  queue = finish(queue, "NBF-1", { kind: "draft-pr", prs: [{ repo: "nbl-ui-platform-libs", url }] }, 5);
  queue = recordPullStates(queue, new Map([["NBF-1", { [url]: "open" as const }], ["NBF-2", { [url]: "merged" as const }]]));
  assert.equal(queue.entries.find((e) => e.ticket.key === "NBF-2")!.pullStates, undefined, "a queued run takes no pull request states");
  assert.deepEqual(unsettledKeys(queue), ["NBF-1"], "an open pull request is asked about again");
  queue = recordPullStates(queue, new Map([["NBF-1", { [url]: "merged" as const }]]));
  assert.deepEqual(queue.entries.find((e) => e.ticket.key === "NBF-1")!.pullStates, { [url]: "merged" });
  assert.deepEqual(unsettledKeys(queue), [], "a merged one is not");
});

test("a parked run keeps its workspace and pane, holds no slot, and is not retried until its workspace is closed", () => {
  let queue = resumeQueue(enqueue(emptyQueue(1), [ticket("A"), ticket("B")], choice, 1));
  queue = markRunning(markStarting(queue, "A", 2), "A", "w1", "w1:p1");
  queue = park(queue, "A", { kind: "needs-human", reason: "which colour?" }, 5);
  const entryA = () => queue.entries.find((e) => e.ticket.key === "A")!;
  assert.deepEqual([entryA().phase, entryA().workspace, entryA().pane, isParked(entryA()), isLive(entryA())], ["finished", "w1", "w1:p1", true, false]);
  assert.deepEqual(nextStarts(queue, 0, 14).map((e) => e.ticket.key), ["B"], "a parked run holds no slot");
  assert.equal(retry(queue, "A", 9), queue, "a second workspace would take the same herdr name");
  queue = unpark(queue, "A");
  assert.deepEqual([entryA().workspace, entryA().pane, entryA().outcome?.kind, isParked(entryA())], [undefined, undefined, "needs-human", false], "closing keeps the outcome");
  assert.deepEqual(keys(retry(queue, "A", 9)), ["B", "A"]);
});

test("finish drops the workspace and pane, and markResumed makes a parked run live again without its old outcome or tracker state", () => {
  const running = markRunning(markStarting(enqueue(emptyQueue(1), [ticket("A")], choice, 1), "A", 2), "A", "w1", "w1:p1");
  const finished = finish(running, "A", { kind: "stopped" }, 5);
  assert.deepEqual([finished.entries[0].workspace, finished.entries[0].pane], [undefined, undefined]);
  assert.equal(markResumed(finished, "A").entries[0].phase, "finished", "a run with no workspace has nothing to resume in");
  const parked = recordPullStates(recordTrackerStates(park(running, "A", { kind: "no-outcome" }, 5), new Map([["A", "started"]])), new Map([["A", { u: "open" as const }]]));
  const [first] = markResumed(parked, "A").entries;
  assert.deepEqual([first.phase, first.outcome, first.finishedAt, first.trackerState, first.pullStates, first.workspace, first.pane, first.seenWorking],
    ["running", undefined, undefined, undefined, undefined, "w1", "w1:p1", true]);
  assert.equal(unpark(running, "A").entries[0].workspace, "w1", "unpark leaves a live run's workspace alone");
});

test("A11-153: the board completes the ticket of a merged run whatever kind its outcome was, except one declared partial or already closed by the board", () => {
  const merged = (fields: Record<string, unknown>) => ({ review: [pr], pullStates: { [pr.url]: "merged" as const }, trackerState: "started", ...fields });
  const withOutcome = (outcome: Parameters<typeof finish>[2], fields: Record<string, unknown> = {}) => {
    const queue = markRunning(markStarting(enqueue(emptyQueue(3), [ticket("A")], choice, 1), "A", 2), "A", "w1", "w1:p1");
    const ended = finish(queue, "A", outcome, 3);
    return { ...ended, entries: ended.entries.map((e) => ({ ...e, ...merged(fields) })) };
  };
  for (const outcome of [{ kind: "needs-human" as const, reason: "q" }, { kind: "crashed" as const, reason: "x" }, { kind: "stopped" as const }]) {
    assert.deepEqual(completableRuns(withOutcome(outcome)).map((e) => e.ticket.key), ["A"], `${outcome.kind}: its merged pull request completes the ticket`);
  }
  assert.deepEqual(completableRuns(withOutcome({ kind: "needs-human", reason: "q" }, { partial: "the settings page" })), [], "a partial run's ticket is left open");
  assert.deepEqual(completableRuns(withOutcome({ kind: "needs-human", reason: "q" }, { closedByBoard: true })), [], "once closed by the board it is not closed again");
  assert.deepEqual(completableRuns(withOutcome({ kind: "needs-human", reason: "q" }, { pullStates: { [pr.url]: "open" } })), [], "an open pull request completes nothing");
  assert.deepEqual(completableRuns(withOutcome({ kind: "needs-human", reason: "q" }, { trackerState: "completed" })), [], "a ticket the tracker finished is left alone");
  assert.deepEqual(unsettledKeys(withOutcome({ kind: "needs-human", reason: "q" })), [], "a merged needs-human run is settled, so the tracker is not asked about it again");
});

test("A11-153: a run's outcome heads are kept on top of each other, its current heads replace each other, and agent-org's own push moves only the heads it pushed over", () => {
  const second = { repo: "app", url: "https://github.com/x/app/pull/2" };
  const queue = endedWith({ kind: "needs-human", reason: "q" }, { review: [pr, second] });
  const recorded = recordOutcomeHeads(recordOutcomeHeads(queue, "A", { [pr.url]: "h1" }), "A", { [second.url]: "k1" });
  assert.deepEqual(recorded.entries[0].outcomeHeads, { [pr.url]: "h1", [second.url]: "k1" });
  const read = recordPullHeads(recordPullHeads(recorded, "A", { [pr.url]: { head: "h1", approved: false } }), "A", { [pr.url]: { head: "h2", approved: true } });
  assert.deepEqual(read.entries[0].pullHeads, { [pr.url]: { head: "h2", approved: true } });
  assert.deepEqual(moveOutcomeHeads(recorded, "A", "h1", "h3").entries[0].outcomeHeads, { [pr.url]: "h3", [second.url]: "k1" });
  assert.deepEqual(moveOutcomeHeads(queue, "A", "h1", "h3"), queue, "a run with none recorded is left as it is");
  const running = markRunning(markStarting(enqueue(emptyQueue(1), [ticket("B")], choice, 1), "B", 2), "B", "w1", "w1:p1");
  assert.deepEqual(recordOutcomeHeads(running, "B", { [pr.url]: "h1" }), running, "only a finished run records them");
});

test("A11-153: markResumed and a new end drop a run's heads, since the round that follows records its own", () => {
  const running = markRunning(markStarting(enqueue(emptyQueue(1), [ticket("A")], choice, 1), "A", 2), "A", "w1", "w1:p1");
  const parked = park(running, "A", { kind: "needs-human", reason: "q" }, 5);
  const withHeads = recordPullHeads(recordOutcomeHeads(parked, "A", { [pr.url]: "h1" }), "A", { [pr.url]: { head: "h2", approved: false } });
  assert.deepEqual([withHeads.entries[0].outcomeHeads, withHeads.entries[0].pullHeads !== undefined], [{ [pr.url]: "h1" }, true]);
  const [resumed] = markResumed(withHeads, "A").entries;
  assert.deepEqual([resumed.outcomeHeads, resumed.pullHeads], [undefined, undefined]);
  const [ended] = finish(withHeads, "A", { kind: "needs-human", reason: "again" }, 9).entries;
  assert.deepEqual([ended.outcomeHeads, ended.pullHeads], [undefined, undefined]);
});

test("A11-258: the pull requests a needs-human run ended with changes requested are recorded for a finished run only, none records nothing, and a resume or a new end drops them", () => {
  const queue = endedWith({ kind: "needs-human", reason: "q" });
  assert.deepEqual(recordOutcomeBlocks(queue, "A", { [pr.url]: "h1" }).entries[0].outcomeBlocks, { [pr.url]: "h1" });
  assert.deepEqual(recordOutcomeBlocks(queue, "A", {}), queue, "a run that stopped on something else carries no record");
  const running = markRunning(markStarting(enqueue(emptyQueue(1), [ticket("B")], choice, 1), "B", 2), "B", "w1", "w1:p1");
  assert.deepEqual(recordOutcomeBlocks(running, "B", { [pr.url]: "h1" }), running, "only a finished run records them");
  const blocked = recordOutcomeBlocks(park(markRunning(markStarting(enqueue(emptyQueue(1), [ticket("A")], choice, 1), "A", 2), "A", "w1", "w1:p1"), "A", { kind: "needs-human", reason: "q" }, 5), "A", { [pr.url]: "h1" });
  assert.deepEqual(markResumed(blocked, "A").entries[0].outcomeBlocks, undefined, "a resumed run records its own at its next end");
  assert.deepEqual(finish(blocked, "A", { kind: "needs-human", reason: "again" }, 9).entries[0].outcomeBlocks, undefined, "and so does a new end");
});

test("a run that ends records the Claude session its worker used, so a review run can resume it", () => {
  const [first] = endedWith({ kind: "draft-pr", prs: [pr] }).entries;
  assert.equal(first.session, "s1");
  assert.deepEqual(first.tokens, { input: 1, output: 2 });
});

test("approve queues a run's open pull requests again, at the end, as a review run that keeps the worker's session and nothing of the run", () => {
  const queue = approve(endedWith({ kind: "draft-pr", prs: [pr] }, { pullStates: { [pr.url]: "open" } }), "A", 9);
  const entryA = queue.entries.find((e) => e.ticket.key === "A");
  assert.deepEqual(keys(queue), ["B", "A"]);
  assert.deepEqual(entryA, { ticket: ticket("A"), repos: [], model: "opus", effort: "high", session: "s1", review: [pr], phase: "queued", queuedAt: 9, ciSince: 2 });
  const ready = endedWith({ kind: "reviewed", prs: [pr] });
  assert.deepEqual(approve(ready, "A", 9), ready, "pull requests ready already are not approved again: Respond to review is theirs");
});

test("approve reviews only the pull requests still open, and leaves a run with none open alone", () => {
  const merged = { repo: "lib", url: "https://github.com/x/lib/pull/2" };
  const queue = endedWith({ kind: "draft-pr", prs: [pr, merged] }, { pullStates: { [pr.url]: "open", [merged.url]: "merged" } });
  assert.deepEqual(approve(queue, "A", 9).entries.find((e) => e.ticket.key === "A")?.review, [pr]);
  const none = endedWith({ kind: "draft-pr", prs: [] });
  assert.deepEqual(approve(none, "A", 9), none, "a draft outcome naming no pull request has nothing to review");
});

test("a retried run that is not a review run starts a fresh worker, and an ended run never keeps an earlier worker's session", () => {
  const handed = endedWith({ kind: "needs-human", reason: "?" });
  const retried = retry(handed, "A", 4);
  assert.equal(retried.entries.find((e) => e.ticket.key === "A")?.session, undefined);
  const rerun = finish(markRunning(markStarting(handed, "A", 5), "A", "w2", "w2:p1"), "A", { kind: "draft-pr", prs: [pr] }, 6);
  assert.equal(rerun.entries.find((e) => e.ticket.key === "A")?.session, undefined, "herdr never named run 2's session, and run 1's is not its");
});

test("approve leaves alone a run that is not an open result: live, handed back, parked, or settled", () => {
  const draft = endedWith({ kind: "draft-pr", prs: [pr] });
  const live = markRunning(markStarting(enqueue(emptyQueue(3), [ticket("A")], choice, 1), "A", 2), "A", "w1", "w1:p1");
  const parked = park(live, "A", { kind: "needs-human", reason: "?" }, 3);
  for (const [why, queue] of [
    ["live", live], ["handed back", endedWith({ kind: "needs-human", reason: "?" })], ["parked", parked],
    ["merged", { ...draft, entries: draft.entries.map((e) => ({ ...e, pullStates: { [pr.url]: "merged" as const } })) }],
    ["completed in the tracker", recordTrackerStates(draft, new Map([["A", "completed"]]))],
  ] as const) assert.deepEqual(approve(queue, "A", 9), queue, why);
});

test("a review run that failed is retried as a review run, and a reviewed one is a result, not retried", () => {
  const review = approve(endedWith({ kind: "draft-pr", prs: [pr] }), "A", 9);
  const crashed = finish(markRunning(markStarting(review, "A", 10), "A", "w2", "w2:p1"), "A", { kind: "crashed", reason: "x" }, 11);
  const retried = retry(crashed, "A", 12).entries.find((e) => e.ticket.key === "A");
  assert.deepEqual([retried?.phase, retried?.review, retried?.session], ["queued", [pr], "s1"]);
  const reviewed = endedWith({ kind: "reviewed", prs: [pr] });
  assert.deepEqual(retry(reviewed, "A", 12), reviewed);
});

test("a move the board made is recorded on its run once, the first one kept, and a retry carries it over", () => {
  const started = markRunning(markStarting(enqueue(emptyQueue(3), [ticket("A")], choice, 1), "A", 2), "A", "w1", "w1:p1");
  const moved = { from: "Todo", to: "In Progress" };
  const recorded = recordMove(started, "A", moved);
  assert.deepEqual(recorded.entries[0].movedFrom, moved);
  assert.deepEqual(recordMove(recorded, "A", { from: "Done", to: "In Progress" }).entries[0].movedFrom, moved, "a second move does not replace the record");
  assert.deepEqual(recordMove(started, "B", moved), started, "a run that is not on the queue records nothing");
  const crashed = finish(recorded, "A", { kind: "crashed", reason: "x" }, 4);
  assert.deepEqual(retry(crashed, "A", 5).entries[0].movedFrom, moved, "a retried run finds its ticket started, so the record is all there is");
});

test("A11-91: clearing a proposed edit drops it and leaves the outcome as the worker wrote it; a run with no proposal is left as it is", () => {
  const edit = { title: "Right title", why: "the title is wrong", base: { title: "Wrong title", description: "text" } };
  const proposed = endedWith({ kind: "checked", reason: "r", edit });
  assert.deepEqual(clearEdit(proposed, "A").entries[0].outcome, { kind: "checked", reason: "r" });
  assert.equal(clearEdit(proposed, "A").entries[0].phase, "finished");
  const plain = endedWith({ kind: "done", reason: "r", evidence: ["e"] });
  assert.deepEqual(clearEdit(plain, "A"), plain, "nothing to clear: the queue is as it was");
  assert.equal(clearEdit(endedWith({ kind: "draft-pr", prs: [] }), "A").entries[0].outcome?.kind, "draft-pr");
});

test("clearing a move drops the record and leaves the run as it was", () => {
  const ended = endedWith({ kind: "checked", reason: "r" });
  const cleared = clearMove(recordMove(ended, "A", { from: "Todo", to: "In Progress" }), "A");
  assert.equal(cleared.entries[0].movedFrom, undefined);
  assert.deepEqual([cleared.entries[0].phase, cleared.entries[0].outcome], ["finished", { kind: "checked", reason: "r" }]);
});

test("new feedback on a run Ready to merge queues a review round at the end that answers it, resuming the worker and keeping its Slack link", () => {
  const published = { link: "https://slack/1", at: 4 };
  const queue = feedbackRound(readyToMerge({ published }), "A", "New review feedback on x", 9);
  assert.deepEqual(keys(queue), ["B", "A"]);
  assert.deepEqual(entryOfA(queue), { ticket: ticket("A"), repos: [], model: "opus", effort: "high", session: "s1", published, review: [pr], phase: "queued", queuedAt: 9,
    feedback: "New review feedback on x", rounds: 1, ciSince: 2 });
});

test("a run the board does not watch gets no round: awaiting a person's review, parked, merged, or handed back", () => {
  const live = markRunning(markStarting(enqueue(emptyQueue(3), [ticket("A")], choice, 1), "A", 2), "A", "w1", "w1:p1");
  for (const [why, queue] of [
    ["awaiting review", endedWith({ kind: "draft-pr", prs: [pr] })], ["live", live], ["parked", park(live, "A", { kind: "no-outcome" }, 3)],
    ["merged", readyToMerge({ pullStates: { [pr.url]: "merged" } })], ["handed back", readyToMerge({ handedBack: "x" })],
  ] as const) assert.deepEqual(feedbackRound(queue, "A", "f", 9), queue, why);
});

test("after three rounds of its own, the next feedback goes to the cap round's deciding agent, on any machine (A11-495); a run handed back is answered with Respond to review, which lets the board carry on", () => {
  assert.equal(MAX_FEEDBACK_ROUNDS, 3);
  const third = readyToMerge({ rounds: 2 });
  assert.equal(entryOfA(feedbackRound(third, "A", "f", 9)).rounds, 3, "the third round still starts");
  const fourth = feedbackRound(readyToMerge({ rounds: 3 }), "A", "a failing check", 9);
  assert.deepEqual([entryOfA(fourth).phase, entryOfA(fourth).rounds, entryOfA(fourth).handedBack, entryOfA(fourth).capRound], ["queued", 3, undefined, { latest: "a failing check" }], "a deciding agent's round, counting no round, and no person");
  const handed = readyToMerge({ rounds: 3, handedBack: "The pull requests keep getting feedback: the board answered 3 rounds on its own and stopped." });
  assert.deepEqual(approve(handed, "A", 10), handed, "its pull requests are ready: Approve is for drafts");
  const asked = entryOfA(respond(handed, "A", 10));
  assert.deepEqual([asked.phase, asked.rounds, asked.handedBack, asked.feedback, asked.asked], ["queued", undefined, undefined, undefined, true],
    "Respond to review starts the count again");
});

test("A11-89: a parked run whose pull request conflicts is queued as a review round that resumes its worker, keeps its session, and holds no workspace", () => {
  const queue = conflictRound(parkedOn({ kind: "needs-human", reason: "which colour?" }), "A", "a conflict line", 9, ON_PR);
  assert.deepEqual(keys(queue), ["B", "A"]);
  // A conflict round answers no review (A11-374): it is no round of the board's own, and the run is told how often this pull request conflicted.
  assert.deepEqual(entryOfA(queue), { ticket: ticket("A"), repos: [], model: "opus", effort: "high", session: "s1", review: [pr], phase: "queued", queuedAt: 9,
    feedback: `Conflict 1 on #${pr.url.split("/").pop()}:\na conflict line`, rounds: 0, conflictRounds: { [pr.url]: 1 }, conflictBase: { [pr.url]: "base-1" }, ciSince: 2 });
});

test("A11-89: a parked run whose conflict is at the base it was last asked to resolve, with its rounds used, is left parked with no handedBack, and a run the board watches or does not resume is left as it is", () => {
  const capped = parkedOn({ kind: "needs-human", reason: "x" }, { rounds: 3, conflictBase: { [pr.url]: "base-1" } });
  assert.deepEqual(conflictRound(capped, "A", "a conflict line", 9, ON_PR), capped, "nothing queued at the cap");
  assert.equal(entryOfA(conflictRound(capped, "A", "a conflict line", 9, ON_PR)).handedBack, undefined, "no handedBack: a parked run reads Needs you already");
  for (const [why, queue] of [
    ["stopped", parkedOn({ kind: "stopped" })], ["checked", parkedOn({ kind: "checked", reason: "nothing to do" })], ["a draft", parkedOn({ kind: "draft-pr", prs: [pr] })],
    ["watched", readyToMerge()], ["tracker completed", parkedOn({ kind: "needs-human", reason: "x" }, { trackerState: "completed" })],
  ] as const) assert.deepEqual(conflictRound(queue, "A", "a conflict line", 9, ON_PR), queue, why);
});

test("Publish queues one run for the ticked runs Ready to merge with their open pull requests, refusing any other run and a second publish", () => {
  const ready = readyToMerge();
  const queued = queuePublish(ready, ["A"], 36);
  assert.deepEqual(queued.publish, { id: "p10", keys: ["A"], prs: [pr], phase: "queued", queuedAt: 36 });
  assert.throws(() => queuePublish(queued, ["A"], 37), /a publish run is under way/);
  assert.throws(() => queuePublish(ready, ["B"], 37), /B is not Ready to merge/);
  assert.throws(() => queuePublish(readyToMerge({ published: { link: null, at: 1 } }), ["A"], 37), /A is not Ready to merge/, "no double posting");
  assert.throws(() => queuePublish(ready, [], 37), /tick at least one/);
  assert.doesNotThrow(() => queuePublish(publishFailed(queued, "x", 40), ["A"], 41), "a finished publish run is no bar to the next");
});

/*
 * Writer runs (A11-94): a new-ticket request is its own record, holds a worker slot only while it runs, and keeps its drafts until each is settled.
 */

