import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";

import { present } from "../../lib/present.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import type { Blocker } from "../../plugins/contracts/tracker-records.types.ts";
import { isParked } from "../board-view/crashed-blockers.ts";
import { liveRunCount } from "../queue/live-runs.ts";
import { amend, byIdentifier, childOrder, dismiss, enqueue, isLive, leaveBatch, PLAN_BATCH_MAX, type Queue, refuseParents, remove, retry } from "../queue/queue-entries-and-outcomes.ts";
import { batched, choice, keys, planChoice, queuedA, readyToMerge, ticket } from "../queue/queue-fixture.ts";
import { recordBlockerDeclared } from "../queue/queue-ticket-text.ts";
import { finish, markResumed, markRunning, markStarting, observe, park, pauseQueue, publishDone, queuePublish, recordBlockers, recordPullStates, recordRepos, recordTrackerStates, resumeQueue, setMax, unpark, unreadBlockerKeys, unsettledKeys } from "../queue/queue-transitions.ts";
import { batchPlanDone, planDone } from "../queue/queue-transitions/plan-done.ts";
import { emptyQueue, loadQueue, saveQueue } from "./queue.ts";
import { nextStarts } from "./queue/starts.ts";

const at = (q: Queue, key: string) => present(q.entries.find((entry) => entry.ticket.key === key), "the queue entry at the given key");

const replaceEntry = (queue: Queue, fields: Partial<Queue["entries"][number]>): Queue => ({ ...queue, entries: queue.entries.map((entry) => ({ ...entry, ...fields })) });

const blockedBy = (state: string) => new Map([["A", [{ key: "LIB-1", state, status: state, pulls: {} }]], ["B", []]]);

/** A queue of one ticket, A, started and running in workspace w1, pane w1:p1. */
const runningOne = (): Queue => {
  const enqueued = enqueue(emptyQueue(1), [ticket("A")], { choice, now: 1 });
  return markRunning(markStarting(enqueued, "A", { now: 2 }), "A", { workspace: "w1", pane: "w1:p1" });
};

test("enqueue adds what you selected, in order, once each, with no repository until the worker chooses", () => {
  let queue = enqueue(emptyQueue(3), [ticket("A"), ticket("B")], { choice, now: 1 });
  queue = enqueue(queue, [ticket("B"), ticket("C")], { choice: { ...choice, model: "sonnet" }, now: 2 });
  assert.deepEqual(keys(queue), ["A", "B", "C"]);
  assert.equal(queue.entries[1].model, "opus", "B kept the choice it was first queued with");
  assert.deepEqual(queue.entries.map((entry) => entry.repos), [[], [], []]);
});

test("a ticket queued to be planned first carries the planning model and effort, and the others do not", () => {
  const queue = enqueue(emptyQueue(3), [ticket("A"), ticket("B")], { choice: { model: "sonnet", effort: "high" }, now: 1, planFirst: { keys: new Set(["A"]), choice: planChoice } });
  assert.deepEqual(queue.entries[0].plan, planChoice);
  assert.deepEqual([queue.entries[0].model, queue.entries[0].effort], ["sonnet", "high"], "it is worked on the run's own choice once planned");
  assert.equal(queue.entries[1].plan, undefined);
});

test("once its plan is attached, a planned ticket is queued again where it was, to be worked, with nothing left of its planning run", () => {
  let queue = enqueue(emptyQueue(3), [ticket("A"), ticket("B")], { choice, now: 1, planFirst: { keys: new Set(["A"]), choice: planChoice } });
  queue = markRunning(markStarting(queue, "A", { now: 2 }), "A", { workspace: "w1", pane: "w1:p1" });
  queue = planDone(observe(queue, "A", { status: "working" }), "A");
  const [first] = queue.entries;
  assert.deepEqual(keys(queue), ["A", "B"]);
  assert.deepEqual({ phase: first.phase, plan: first.plan, planned: first.planned, workspace: first.workspace, pane: first.pane, startedAt: first.startedAt, seenWorking: first.seenWorking, queuedAt: first.queuedAt },
    { phase: "queued", plan: undefined, planned: true, workspace: undefined, pane: undefined, startedAt: undefined, seenWorking: undefined, queuedAt: 1 });
  assert.deepEqual(nextStarts(resumeQueue(queue), { load: 0, cores: 4 }).map((entry) => entry.ticket.key), ["A", "B"], "it starts in its old place");
});

test("a retried planning run plans again, and a retried planned run keeps its mark", () => {
  let queue = enqueue(emptyQueue(3), [ticket("A")], { choice, now: 1, planFirst: { keys: new Set(["A"]), choice: planChoice } });
  queue = retry(finish(markStarting(queue, "A", { now: 2 }), "A", { outcome: { kind: "crashed", reason: "herdr refused" }, now: 3 }), "A", { now: 4 });
  assert.deepEqual(queue.entries[0].plan, planChoice);
  queue = planDone(queue, "A");
  queue = retry(finish(markStarting(queue, "A", { now: 5 }), "A", { outcome: { kind: "crashed", reason: "herdr refused" }, now: 6 }), "A", { now: 7 });
  assert.deepEqual([queue.entries[0].plan, queue.entries[0].planned], [undefined, true]);
});

test("the tickets one press of Queue plans first are one batch, of 8 at most in queue order, and a run of one is no batch", () => {
  const tickets = Array.from({ length: 10 }, (_, i) => ticket(`T${i + 1}`));
  let queue = enqueue(emptyQueue(3), [ticket("OLD")], { choice, now: 1, planFirst: { keys: new Set(["OLD"]), ...batched } });
  queue = enqueue(queue, [ticket("OLD"), ...tickets, ticket("WORK")], { choice, now: 2, planFirst: { keys: new Set(["OLD", ...tickets.map((t) => t.key)]), ...batched } });
  const batchOf = (key: string) => present(queue.entries.find((entry) => entry.ticket.key === key), "the queue entry of the batch key").batch;
  assert.equal(PLAN_BATCH_MAX, 8);
  assert.deepEqual(tickets.slice(0, 8).map((t) => batchOf(t.key)), Array.from({ length: 8 }, () => "b2-0"), "the first 8, in queue order");
  assert.deepEqual(tickets.slice(8).map((t) => batchOf(t.key)), ["b2-1", "b2-1"], "the rest are the next run");
  assert.equal(batchOf("OLD"), undefined, "a ticket queued at another time, alone, is never batched with them");
  assert.equal(batchOf("WORK"), undefined, "a ticket not planned first is in no batch");
  const nine = enqueue(emptyQueue(3), tickets.slice(0, 9), { choice, now: 3, planFirst: { keys: new Set(tickets.map((t) => t.key)), ...batched } });
  assert.equal(nine.entries[8].batch, undefined, "the ninth of nine is planned alone");
  const alone = enqueue(emptyQueue(3), tickets.slice(0, 2), { choice, now: 4, planFirst: { keys: new Set(["T1", "T2"]), choice: planChoice } });
  assert.deepEqual(alone.entries.map((entry) => entry.batch), [undefined, undefined], "a planner that does not batch plans each alone");
});

test("a batch is one run: its tickets take one slot between them, starting or running, and a full queue starts none of a new batch", () => {
  const plan = { keys: new Set(["A", "B", "C"]), ...batched };
  let queue = resumeQueue(enqueue(emptyQueue(1), [ticket("A"), ticket("B"), ticket("C"), ticket("D")], { choice, now: 1, planFirst: plan }));
  assert.deepEqual(nextStarts(queue, { load: 0, cores: 14 }).map((entry) => entry.ticket.key), ["A", "B", "C"], "one slot holds the whole batch, and D waits");
  queue = setMax(markStarting(markStarting(queue, "A", { now: 2 }), "B", { now: 2 }), 3);
  assert.deepEqual(nextStarts(queue, { load: 0, cores: 14 }).map((entry) => entry.ticket.key), ["C", "D"], "two tickets of a starting batch take one slot of three, and C, left behind, takes one of its own");
  for (const key of ["A", "B"]) queue = markRunning(queue, key, { workspace: "w1", pane: "w1:p1" });
  assert.deepEqual(nextStarts(setMax(queue, 1), { load: 0, cores: 14 }), [], "a running batch fills the only slot");
});

test("A11-77: a batch's planned ticket keeps the blockers its planner said to wait on to merge, nextStarts holds it until they merge, and a retry drops them", () => {
  const plan = { keys: new Set(["A", "B", "C"]), ...batched };
  const pull = "https://github.com/acme/nbl-ui-netbox/pull/12";
  const open: Blocker = { key: "A", state: "started", status: "In Review", branch: "a", pulls: { [pull]: "open" } };
  const merged: Blocker = { ...open, pulls: { [pull]: "merged" } };
  let queue = enqueue({ ...emptyQueue(3), paused: false }, [ticket("A"), ticket("B"), ticket("C")], { choice, now: 1, planFirst: plan });
  queue = batchPlanDone(queue, "B", { repo: "nbl-ui-netbox", waitMerged: ["A"] });
  queue = batchPlanDone(queue, "C", { repo: "nbl-ui-netbox" });
  assert.deepEqual([at(queue, "B").waitMerged, at(queue, "C").waitMerged], [["A"], undefined], "set only when the planner named one to wait on");
  assert.equal(at(queue, "B").plannedRepo, "nbl-ui-netbox");
  queue = recordBlockers(queue, new Map([["B", [open]]]));
  assert.deepEqual(nextStarts(queue, { load: 0, cores: 14 }).map((entry) => entry.ticket.key), ["A", "C"], "B holds no slot while its blocker's pull request is open, though both are in one repository");
  queue = recordBlockers(queue, new Map([["B", [merged]]]));
  assert.deepEqual(nextStarts(queue, { load: 0, cores: 14 }).map((entry) => entry.ticket.key), ["A", "C"], "its merged pull request is not read yet (A11-206)");
  queue = recordBlockerDeclared(queue, "B", { url: pull, declared: { kind: "none" } });
  assert.deepEqual(nextStarts(queue, { load: 0, cores: 14 }).map((entry) => entry.ticket.key), ["A", "C"], "A is still queued, so its merged pull request does not let B go (A11-206)");
  queue = finish(queue, "A", { outcome: { kind: "ready-pr", prs: [] }, now: 2 });
  assert.deepEqual(nextStarts(queue, { load: 0, cores: 14 }).map((entry) => entry.ticket.key), ["B"], "once A's run has ended, its pull request has merged and been read, B starts, and C waits to stack on it");
  const retried = retry(finish(queue, "B", { outcome: { kind: "crashed", reason: "gone" }, now: 3 }), "B", { now: 4 });
  assert.deepEqual([at(retried, "B").plannedRepo, at(retried, "B").waitMerged], [undefined, undefined], "a retried run has no planned repository, so it has no mark either");
});

function assertGoneBlockerHoldsNothing(state: string): void {
  const gone: Blocker = { key: "LIB-1", state, status: state, branch: "lib-1", head: "b".repeat(40), pulls: { "https://github.com/acme/app/pull/3": "open" } };
  const queue = recordBlockers({ ...enqueue(emptyQueue(2), [ticket("A")], { choice, now: 1 }), paused: false }, new Map([["A", [gone]]]));
  assert.deepEqual(nextStarts(queue, { load: 0, cores: 14 }).map((entry) => entry.ticket.key), ["A"], `its ${state} blocker will never finish, so nothing holds the run`);
  const held = recordBlockers(queue, new Map([["A", [gone, { key: "LIB-2", state: "started", status: "In Progress", pulls: {} }]]]));
  assert.deepEqual(nextStarts(held, { load: 0, cores: 14 }), [], `a ${state} blocker beside one that may still finish: the other still holds it`);
}

test("A11-497: a run whose only blocker is canceled starts, and so does one whose only blocker is a duplicate", () => {
  for (const state of ["canceled", "duplicate"]) assertGoneBlockerHoldsNothing(state);
});

test("a ticket of a batch leaves it when it starts alone, when its plan is attached, and when it is retried", () => {
  const plan = { keys: new Set(["A", "B"]), ...batched };
  let queue = enqueue(emptyQueue(3), [ticket("A"), ticket("B")], { choice, now: 1, planFirst: plan });
  assert.deepEqual([leaveBatch(queue, "A").entries[0].batch, leaveBatch(queue, "A").entries[1].batch], [undefined, "b1-0"]);
  queue = recordBlockers(queue, new Map([["A", []], ["B", []]]));
  for (const key of ["A", "B"]) queue = markRunning(markStarting(queue, key, { now: 2 }), key, { workspace: "w1", pane: "w1:p1" });
  const done = batchPlanDone(queue, "A", { repo: "nbl-ui-netbox" });
  const [first] = done.entries;
  assert.deepEqual({ phase: first.phase, batch: first.batch, plan: first.plan, planned: first.planned, plannedRepo: first.plannedRepo, blockers: first.blockers },
    { phase: "queued", batch: undefined, plan: undefined, planned: true, plannedRepo: "nbl-ui-netbox", blockers: undefined });
  assert.deepEqual(unreadBlockerKeys(done), ["A"], "its blockers are read again, since its batch's order was just recorded");
  assert.equal(batchPlanDone(queue, "B", { repo: null }).entries[1].plannedRepo, undefined, "a ticket the planner named no repository for records none");
  const retried = present(retry(finish(queue, "B", { outcome: { kind: "crashed", reason: "gone" }, now: 3 }), "B", { now: 4 }).entries.find((entry) => entry.ticket.key === "B"), "the retried queue entry of ticket B");
  assert.deepEqual([retried.batch, retried.plan], [undefined, planChoice], "a retried ticket of a batch is planned again, alone");
});

test("a retried review round goes on with its run's outcome record, and a retried first run starts a fresh one (A11-430)", () => {
  const outcomeRun = { since: 2, rounds: [{ startedAt: 2, endedAt: 3, outcome: "ready-pr" }] };
  const started = runningOne();
  const first = finish(started, "A", { outcome: { kind: "crashed", reason: "gone" }, now: 3, record: { session: "s1", outcomeRun } });
  assert.equal(retry(first, "A", { now: 4 }).entries[0].outcomeRun, undefined, "a fresh worker is a fresh run");
  const review = finish(replaceEntry(started, { review: [{ repo: "r", url: "https://github.com/x/r/pull/1" }] }), "A", { outcome: { kind: "crashed", reason: "gone" }, now: 3, record: { session: "s1", outcomeRun } });
  assert.deepEqual(retry(review, "A", { now: 4 }).entries[0].outcomeRun, outcomeRun, "the round resumes the same session, so its record goes on and its earlier turns are not counted again");
});

test("the repositories a worker made worktrees in are recorded on its entry", () => {
  const queue = recordRepos(enqueue(emptyQueue(1), [ticket("A")], { choice, now: 1 }), "A", ["nbl-ui-netbox", "nbl-ui-platform-libs"]);
  assert.deepEqual(queue.entries[0].repos, ["nbl-ui-netbox", "nbl-ui-platform-libs"], "a ticket can land in several");
});

test("amend and remove touch a queued entry only", () => {
  let queue = enqueue(emptyQueue(3), [ticket("A"), ticket("B")], { choice, now: 1 });
  queue = markStarting(queue, "A", { now: 2 });
  queue = amend(amend(queue, "A", { model: "sonnet" }), "B", { model: "sonnet", effort: "max" });
  assert.equal(queue.entries[0].model, "opus", "A started with opus and keeps it");
  assert.deepEqual([queue.entries[1].model, queue.entries[1].effort], ["sonnet", "max"]);
  const left = remove(remove(queue, "A"), "B");
  assert.deepEqual(keys(left), ["A"], "a started entry is not removed");
});

test("a new queue is paused, and nothing starts until it is started; pausing again stops new starts", () => {
  let queue = queuedA();
  assert.equal(queue.paused, true, "queueing is never also starting");
  assert.deepEqual(nextStarts(queue, { load: 0, cores: 14 }), []);
  queue = resumeQueue(queue);
  assert.deepEqual(nextStarts(queue, { load: 0, cores: 14 }).map((entry) => entry.ticket.key), ["A"]);
  assert.deepEqual(nextStarts(pauseQueue(queue), { load: 0, cores: 14 }), []);
});

test("nextStarts fills free slots in queue order, counts starting and running alike, and starts nothing past the host's cores", () => {
  let queue = resumeQueue(enqueue(emptyQueue(2), [ticket("A"), ticket("B"), ticket("C")], { choice, now: 1 }));
  assert.deepEqual(nextStarts(queue, { load: 1, cores: 14 }).map((entry) => entry.ticket.key), ["A", "B"]);
  queue = markStarting(queue, "A", { now: 2 });
  assert.deepEqual(nextStarts(queue, { load: 1, cores: 14 }).map((entry) => entry.ticket.key), ["B"]);
  queue = markRunning(markStarting(queue, "B", { now: 3 }), "B", { workspace: "w2", pane: "w2:p1" });
  assert.deepEqual(nextStarts(queue, { load: 1, cores: 14 }), [], "both slots are taken");
  queue = setMax(queue, 3);
  assert.deepEqual(nextStarts(queue, { load: 14, cores: 14 }).map((entry) => entry.ticket.key), ["C"], "exactly equal to the cores does not refuse");
  assert.deepEqual(nextStarts(queue, { load: 14.01, cores: 14 }), [], "past them it does");
  assert.throws(() => setMax(queue, 0), /1 or more/);
});

test("nextStarts passes over a run waiting on a blocker, which holds no slot, and starts it once the blocker is done", () => {
  let queue = resumeQueue(enqueue(emptyQueue(1), [ticket("A"), ticket("B")], { choice, now: 1 }));
  assert.deepEqual(unreadBlockerKeys(queue), ["A", "B"], "nothing read yet");
  queue = recordBlockers(queue, blockedBy("started"));
  assert.deepEqual(unreadBlockerKeys(queue), []);
  assert.deepEqual(nextStarts(queue, { load: 0, cores: 14 }).map((entry) => entry.ticket.key), ["B"], "B starts first though it was queued after A");
  queue = recordBlockers(queue, blockedBy("completed"));
  assert.deepEqual(nextStarts(queue, { load: 0, cores: 14 }).map((entry) => entry.ticket.key), ["A"]);
  const started = recordBlockers(markStarting(queue, "A", { now: 2 }), blockedBy("started"));
  assert.deepEqual(started.entries[0].blockers, [{ key: "LIB-1", state: "completed", status: "completed", pulls: {} }], "a run that has started keeps what it started with");
});

test("observe marks working, and a status that is none of the four ordinary ones as waiting on a person", () => {
  let queue = runningOne();
  queue = observe(queue, "A", { status: "idle" });
  assert.equal(queue.entries[0].seenWorking, false, "idle before the first prompt is taken is not a finished turn");
  queue = observe(observe(queue, "A", { status: "working" }), "A", { status: "idle" });
  assert.equal(queue.entries[0].seenWorking, true);
  assert.equal(observe(queue, "A", { status: "blocked" }).entries[0].waiting, true);
  assert.equal(observe(queue, "A", { status: "working" }).entries[0].waiting, false);
});

test("retry puts a finished entry back at the end, except a draft pull request, which is the result", () => {
  let queue = enqueue(emptyQueue(3), [ticket("A"), ticket("B"), ticket("C")], { choice, now: 1 });
  queue = finish(queue, "A", { outcome: { kind: "crashed", reason: "x" }, now: 5 });
  queue = finish(queue, "B", { outcome: { kind: "draft-pr", prs: [{ repo: "nbl-ui-netbox", url: "u" }] }, now: 5 });
  queue = retry(retry(queue, "A", { now: 9 }), "B", { now: 9 });
  assert.deepEqual(keys(queue), ["B", "C", "A"]);
  assert.deepEqual([queue.entries[2].phase, queue.entries[2].outcome, queue.entries[2].queuedAt], ["queued", undefined, 9]);
  assert.equal(queue.entries[0].phase, "finished");
});

test("the queue file round-trips, and a missing one is an empty queue", () => {
  const path = join(temporaryDirectory("ticket-queue-"), "tickets", "queue.json");
  assert.deepEqual(loadQueue(path, 4), emptyQueue(4));
  const queue = queuedA();
  saveQueue(path, queue);
  assert.deepEqual(loadQueue(path, 9), queue, "the saved max wins over the default");
  saveQueue(path, resumeQueue(queue));
  assert.equal(loadQueue(path, 9).paused, false, "a started queue stays started across a restart of the board");
});

test("finished runs are read from the tracker until it settles their ticket, and a live run never is", () => {
  let queue: Queue = enqueue(emptyQueue(3), [ticket("NBF-1"), ticket("NBF-2"), ticket("NBF-3")], { choice: { model: "opus", effort: "high" }, now: 0 });
  queue = finish(queue, "NBF-1", { outcome: { kind: "draft-pr", prs: [] }, now: 5 });
  queue = finish(queue, "NBF-2", { outcome: { kind: "needs-human", reason: "r" }, now: 5 });
  assert.deepEqual(unsettledKeys(queue), ["NBF-1", "NBF-2"], "NBF-3 is still queued");
  queue = recordTrackerStates(queue, new Map([["NBF-1", "completed"], ["NBF-2", "started"], ["NBF-3", "completed"]]));
  assert.equal(present(queue.entries.find((entry) => entry.ticket.key === "NBF-1"), "the queue entry of NBF-1").trackerState, "completed");
  assert.equal(present(queue.entries.find((entry) => entry.ticket.key === "NBF-3"), "the queue entry of NBF-3").trackerState, undefined, "a queued run takes no tracker state");
  assert.deepEqual(unsettledKeys(queue), ["NBF-2"], "a completed ticket is not asked about again");
});

test("a finished run records its pull requests' states, and one they settle is not asked about again", () => {
  const url = "https://github.com/netboxlabs/nbl-ui-platform-libs/pull/775";
  let queue: Queue = enqueue(emptyQueue(3), [ticket("NBF-1"), ticket("NBF-2")], { choice: { model: "opus", effort: "high" }, now: 0 });
  queue = finish(queue, "NBF-1", { outcome: { kind: "draft-pr", prs: [{ repo: "nbl-ui-platform-libs", url }] }, now: 5 });
  queue = recordPullStates(queue, new Map([["NBF-1", { [url]: "open" as const }], ["NBF-2", { [url]: "merged" as const }]]));
  assert.equal(present(queue.entries.find((entry) => entry.ticket.key === "NBF-2"), "the queue entry of NBF-2").pullStates, undefined, "a queued run takes no pull request states");
  assert.deepEqual(unsettledKeys(queue), ["NBF-1"], "an open pull request is asked about again");
  queue = recordPullStates(queue, new Map([["NBF-1", { [url]: "merged" as const }]]));
  assert.deepEqual(present(queue.entries.find((entry) => entry.ticket.key === "NBF-1"), "the queue entry of NBF-1").pullStates, { [url]: "merged" });
  assert.deepEqual(unsettledKeys(queue), [], "a merged one is not");
});

test("a parked run keeps its workspace and pane, holds no slot, and is not retried until its workspace is closed", () => {
  let queue = resumeQueue(enqueue(emptyQueue(1), [ticket("A"), ticket("B")], { choice, now: 1 }));
  queue = markRunning(markStarting(queue, "A", { now: 2 }), "A", { workspace: "w1", pane: "w1:p1" });
  queue = park(queue, "A", { outcome: { kind: "needs-human", reason: "which colour?" }, now: 5 });
  const entryA = () => present(queue.entries.find((entry) => entry.ticket.key === "A"), "the queue entry of ticket A");
  assert.deepEqual([entryA().phase, entryA().workspace, entryA().pane, isParked(entryA()), isLive(entryA())], ["finished", "w1", "w1:p1", true, false]);
  assert.deepEqual(nextStarts(queue, { load: 0, cores: 14 }).map((entry) => entry.ticket.key), ["B"], "a parked run holds no slot");
  assert.equal(retry(queue, "A", { now: 9 }), queue, "a second workspace would take the same herdr name");
  queue = unpark(queue, "A");
  assert.deepEqual([entryA().workspace, entryA().pane, entryA().outcome?.kind, isParked(entryA())], [undefined, undefined, "needs-human", false], "closing keeps the outcome");
  assert.deepEqual(keys(retry(queue, "A", { now: 9 })), ["B", "A"]);
});

test("finish drops the workspace and pane, and markResumed makes a parked run live again without its old outcome or tracker state", () => {
  const running = runningOne();
  const finished = finish(running, "A", { outcome: { kind: "stopped" }, now: 5 });
  assert.deepEqual([finished.entries[0].workspace, finished.entries[0].pane], [undefined, undefined]);
  assert.equal(markResumed(finished, "A").entries[0].phase, "finished", "a run with no workspace has nothing to resume in");
  const parked = recordPullStates(recordTrackerStates(park(running, "A", { outcome: { kind: "no-outcome" }, now: 5 }), new Map([["A", "started"]])), new Map([["A", { u: "open" as const }]]));
  const [first] = markResumed(parked, "A").entries;
  assert.deepEqual([first.phase, first.outcome, first.finishedAt, first.trackerState, first.pullStates, first.workspace, first.pane, first.seenWorking],
    ["running", undefined, undefined, undefined, undefined, "w1", "w1:p1", true]);
  assert.equal(unpark(running, "A").entries[0].workspace, "w1", "unpark leaves a live run's workspace alone");
});

test("dismiss takes a finished run off the board, and leaves a queued, live, parked or being-published one where it is", () => {
  let queue = resumeQueue(enqueue(emptyQueue(2), [ticket("A"), ticket("B"), ticket("C")], { choice, now: 1 }));
  queue = markRunning(markStarting(queue, "A", { now: 2 }), "A", { workspace: "w1", pane: "w1:p1" });
  assert.equal(dismiss(queue, "A"), queue, "a live run is Stop's");
  assert.equal(dismiss(queue, "B"), queue, "a queued run is Remove's");
  queue = park(queue, "A", { outcome: { kind: "needs-human", reason: "which colour?" }, now: 5 });
  assert.equal(dismiss(queue, "A"), queue, "a parked run's workspace is closed first, so no workspace is left with no run to close it");
  queue = unpark(queue, "A");
  assert.deepEqual(keys(dismiss(queue, "A")), ["B", "C"], "once closed, it goes");
  queue = finish(markRunning(markStarting(queue, "B", { now: 6 }), "B", { workspace: "w2", pane: "w2:p1" }), "B", { outcome: { kind: "checked", reason: "already fixed" }, now: 8 });
  assert.deepEqual(keys(dismiss(queue, "B")), ["A", "C"], "a checked run is dismissed like any other");
  assert.equal(dismiss(queue, "NOPE"), queue);
});

test("a checked run is not retried: a second worker would check the same thing again", () => {
  let queue = resumeQueue(enqueue(emptyQueue(1), [ticket("A")], { choice, now: 1 }));
  queue = finish(markRunning(markStarting(queue, "A", { now: 2 }), "A", { workspace: "w1", pane: "w1:p1" }), "A", { outcome: { kind: "checked", reason: "nothing to change" }, now: 5 });
  assert.equal(retry(queue, "A", { now: 9 }), queue);
  assert.deepEqual(queue.entries[0].outcome, { kind: "checked", reason: "nothing to change" });
});

test("a run the publish run under way is posting is not dismissed until the publish run has ended", () => {
  const publishing = queuePublish(readyToMerge(), ["A"], { now: 36 });
  assert.equal(dismiss(publishing, "A"), publishing);
  const dismissed = dismiss(publishDone(publishing, ["https://slack/1"], 40), "A");
  assert.deepEqual(keys(dismissed), ["B"]);
});

test("A11-76: the queue refuses a parent, a ticket with open sub-issues, whole and naming why, and takes it once its sub-issues are all done", () => {
  const epic = { ...ticket("A11-24"), children: ["A11-25", "A11-26"] };
  const before = enqueue(emptyQueue(3), [ticket("A")], { choice, now: 1 });
  assert.throws(() => enqueue(before, [ticket("B"), epic], { choice, now: 2 }),
    /^Error: A11-24 has 2 open sub-issues \(A11-25, A11-26\): a parent is not queued, because it has nothing of its own to build\. Queue its children instead$/);
  assert.throws(() => refuseParents([{ ...ticket("A11-9"), children: ["A11-10"] }]), /A11-9 has 1 open sub-issue \(A11-10\)/);
  const settled = enqueue(before, [ticket("B"), { ...epic, children: [] }], { choice, now: 2 });
  assert.deepEqual(keys(settled), ["A", "B", "A11-24"], "an epic whose sub-issues are all done or canceled is queued as any ticket is");
  const after = enqueue(before, [ticket("C")], { choice, now: 2 });
  assert.deepEqual(keys(after), ["A", "C"], "a ticket read before sub-issues were (no children field) is ordinary");
});

test("A11-76: a parent's children are queued in their blocking order, siblings first, and by identifier where nothing orders them", () => {
  const blockers = new Map([["A11-25", [{ key: "A11-27" }]], ["A11-27", [{ key: "A11-26" }, { key: "OTHER-1" }]], ["A11-26", []]]);
  assert.deepEqual(childOrder(["A11-25", "A11-26", "A11-27", "A11-100"], blockers), { keys: ["A11-26", "A11-27", "A11-25", "A11-100"], note: null },
    "A11-26 blocks A11-27, which blocks A11-25; a blocker that is not a sibling orders nothing; A11-100 is free and last by identifier");
  const queued = enqueue(emptyQueue(3), childOrder(["A11-25", "A11-26", "A11-27"], blockers).keys.map(ticket), { choice, now: 1 });
  assert.deepEqual(keys(queued), ["A11-26", "A11-27", "A11-25"], "the queue runs them in that order");
});

test("A11-76: with no blocking relations to read, a parent's children go in identifier order, and the note says so; a cycle is named", () => {
  assert.deepEqual(childOrder(["A11-10", "A11-9", "A11-100", "A11-9"], null),
    { keys: ["A11-9", "A11-10", "A11-100"], note: "the tracker gives no blocking order, so they are queued in identifier order" });
  const cycle = childOrder(["A-3", "A-1", "A-2"], new Map([["A-1", [{ key: "A-2" }]], ["A-2", [{ key: "A-1" }]], ["A-3", []]]));
  assert.deepEqual(cycle, { keys: ["A-3", "A-1", "A-2"], note: "the blocking relations among A-1, A-2 go round in a cycle, so those are queued in identifier order" });
  assert.ok(byIdentifier("A11-9", "A11-10") < 0 && byIdentifier("B-1", "A-2") > 0);
});

test("the live runs are the starting and running ones, a batch counted once, and the publish run while it is under way", () => {
  let queue = resumeQueue(enqueue(emptyQueue(5), [ticket("A"), ticket("B"), ticket("C")], { choice, now: 1 }));
  assert.equal(liveRunCount(queue), 0, "queued is not live");
  queue = markRunning(markStarting(queue, "A", { now: 2 }), "A", { workspace: "w1", pane: "w1:p1" });
  queue = markStarting(queue, "B", { now: 3 });
  assert.equal(liveRunCount(queue), 2);
  queue = { ...queue, entries: queue.entries.map((entry) => (entry.ticket.key === "A" || entry.ticket.key === "C" ? { ...entry, phase: "running" as const, batch: "b1" } : entry)) };
  assert.equal(liveRunCount(queue), 2, "A and C are one batch's run");
  queue = { ...queue, publish: { id: "p1", keys: [], prs: [], phase: "running", queuedAt: 4 } };
  assert.equal(liveRunCount(queue), 3);
  queue = finish(queue, "B", { outcome: { kind: "stopped" }, now: 5 });
  assert.equal(liveRunCount({ ...queue, publish: { ...present(queue.publish, "the publish run of the queue"), phase: "finished" } }), 1);
});

test("A11-257: the queue holds a ticket with an open decision or an ungrilled screen like any other: its planner settles it", () => {
  const open = { ...ticket("A"), description: "## Acceptance\n\n- Decide whether the list sorts.\n" };
  const enqueued = enqueue(emptyQueue(2), [open], { choice, now: 1 });
  assert.deepEqual(keys(enqueued), ["A"]);
  const screened = enqueue(emptyQueue(2), [{ ...ticket("B"), description: "**Screen:** yes\n" }], { choice, now: 1 });
  assert.deepEqual(keys(screened), ["B"]);
});
