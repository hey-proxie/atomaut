/**
 * Split out of `src/ticket-mode/queue.test.ts` (part 2) so each test file stays within 500 lines (max-lines burndown).
 * Hooks and setup from the original file are repeated here so this part keeps its isolation.
 */
// @ts-check

import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { tmpDir } from "../lib/tmp-fixture.ts";
import {
  runActions, runStatus, waitNote, workingNote,
} from "./board-view/pull-status-and-notes.ts";
import { liveRunCount } from "./queue/live-runs.ts";
import {
  byIdentifier, childOrder, refuseParents, dismiss, enqueue, BACKGROUND_GONE, BACKGROUND_GONE_MS,
  retry, type Queue,
} from "./queue/queue-entries-and-outcomes.ts";
import {
  approve, checkRound, respond, recordPathsFailure, startAnyway, feedbackRound,
  markPublishRunning, markPublishStarting, publishDone, publishFailed, publishStarts,
  queuePublish, finish, markRunning, markStarting, park, noteWorking, recordBlockers,
  watchWorking, recordTrackerStates, pauseQueue, resumeQueue, unpark, recordPaths,
} from "./queue/queue-transitions.ts";
import { talk } from "./queue/talk.ts";
import { emptyQueue, loadQueue, nextStarts, saveQueue } from "./queue.ts";

import {
  GREEN_HEAD, HOUR, MINUTE, choice, endedWith, entryOfA, keys, noteOfA, pr, readA, readyToMerge,
  runningA, ticket, waitingOnShell, workingA,
} from "./queue.test.support.ts";

test("Publish on a machine that publishes before review queues a run awaiting only its review, refuses it by default, and refuses a draft, red checks or an unread head under either setting", () => {
  const unreviewed = (fields: Record<string, unknown> = {}, head: Record<string, unknown> = {}) => readyToMerge({ pullHeads: { [pr.url]: { ...GREEN_HEAD, approved: false, review: "none", ...head } }, ...fields });
  assert.deepEqual(queuePublish(unreviewed(), ["A"], 36, "awaiting-review").publish?.keys, ["A"]);
  assert.deepEqual(queuePublish(readyToMerge(), ["A"], 36, "awaiting-review").publish?.keys, ["A"], "Ready to merge still publishes");
  assert.throws(() => queuePublish(unreviewed(), ["A"], 36), /A is not Ready to merge, so it cannot be published/, "the default is today's");
  assert.throws(() => queuePublish(unreviewed(), ["A"], 36, "ready-to-merge"), /A is not Ready to merge, so/);
  for (const [why, queue] of [["red", unreviewed({}, { red: ["gate"] })], ["running", unreviewed({}, { pending: ["suite"] })], ["not read yet", readyToMerge({ pullHeads: {} })],
    ["a draft", unreviewed({ outcome: { kind: "draft-pr", prs: [pr] } })], ["published", unreviewed({ published: { link: null, at: 1 } })]] as const) {
    assert.throws(() => queuePublish(queue, ["A"], 36, "awaiting-review"), /A is not Ready to merge, nor awaiting only its review/, why);
  }
});

test("a publish run holds a slot while it is live, starts while workers are paused, and its result marks its runs Published or leaves them as they were", () => {
  const queued = queuePublish(pauseQueue(readyToMerge()), ["A"], 36);
  assert.equal(publishStarts(queued), true, "the person just asked for it");
  assert.equal(publishStarts({ ...queued, max: 0 }), false, "but it needs a free slot");
  const running = markPublishRunning(markPublishStarting(queued, 37), "w9", "w9:p1");
  assert.equal(nextStarts({ ...resumeQueue(enqueue(running, [ticket("C"), ticket("D")], choice, 38)), max: 2 }, 1, 8).length, 1, "it holds one of two slots");
  const done = publishDone(running, ["https://slack/1", "https://slack/2"], 50);
  assert.deepEqual(entryOfA(done).published, { link: "https://slack/1", at: 50 }, "the first link");
  assert.deepEqual([done.publish?.phase, done.publish?.workspace, done.publish?.pane], ["finished", undefined, undefined]);
  const failed = publishFailed(running, "no channel for nbl-ui-netbox", 50);
  assert.deepEqual([entryOfA(failed).published, failed.publish?.failure], [undefined, "no channel for nbl-ui-netbox"]);
  const path = join(tmpDir("ticket-queue-publish-"), "queue.json");
  saveQueue(path, done);
  assert.deepEqual(loadQueue(path, 3).publish, done.publish, "the publish run survives a restart of the board");
});

test("Respond to review queues a round now on a run Ready to merge or Published, resuming the worker", () => {
  const published = { link: "https://slack/1", at: 4 };
  const queue = respond(readyToMerge({ published, rounds: 2 }), "A", 9);
  assert.deepEqual(keys(queue), ["B", "A"]);
  assert.deepEqual(entryOfA(queue), { ticket: ticket("A"), repos: [], model: "opus", effort: "high", session: "s1", published, review: [pr], phase: "queued", queuedAt: 9, asked: true, ciSince: 2 });
});

test("A11-154: Respond to review queues a round on a finished run with a pull request open whatever its outcome ended on, resuming the worker", () => {
  const open = { review: [pr], pullStates: { [pr.url]: "open" } };
  for (const outcome of [
    { kind: "needs-human", reason: "which colour?" }, { kind: "crashed", reason: "herdr finds no agent in its workspace" }, { kind: "no-outcome" }, { kind: "wrong-repo", where: "a11ign/control" },
    { kind: "ready-pr", prs: [pr] }, { kind: "reviewed", prs: [pr] },
  ] as const) {
    const asked = entryOfA(respond(endedWith(outcome, open), "A", 9));
    assert.deepEqual([asked.phase, asked.review, asked.session, asked.asked, asked.outcome], ["queued", [pr], "s1", true, undefined], outcome.kind);
  }
});

test("A11-154: Respond to review on a run whose pull requests are drafts approves them, marking them ready and starting the same round", () => {
  const draft = endedWith({ kind: "draft-pr", prs: [pr] }, { pullStates: { [pr.url]: "open" } });
  assert.deepEqual(respond(draft, "A", 9), approve(draft, "A", 9));
  assert.deepEqual([entryOfA(respond(draft, "A", 9)).phase, entryOfA(respond(draft, "A", 9)).review], ["queued", [pr]]);
});

test("A11-154: Respond to review that cannot act throws the reason, and changes nothing", () => {
  const live = markRunning(markStarting(enqueue(emptyQueue(3), [ticket("A")], choice, 1), "A", 2), "A", "w1", "w1:p1");
  const queued = respond(readyToMerge(), "A", 9);
  const refused: [string, Queue, RegExp][] = [
    ["a run not on the board", readyToMerge(), /Z is not on the board/],
    ["a run still running", live, /A is still running/],
    ["a run not yet run", enqueue(emptyQueue(3), [ticket("A")], choice, 1), /A has not run yet/],
    ["a round already queued", queued, /a round is already queued for A/],
    ["a talk session already queued", talk(readyToMerge(), "A", 9), /a talk session is already queued for A/],
    ["no pull request open", endedWith({ kind: "needs-human", reason: "x" }), /A has no pull request open/],
    ["a merged pull request", readyToMerge({ pullStates: { [pr.url]: "merged" } }), /A has no pull request open/],
    ["completed in the tracker", recordTrackerStates(readyToMerge(), new Map([["A", "completed"]])), /A's ticket is completed in the tracker, so there is nothing to respond to/],
    ["canceled in the tracker", recordTrackerStates(readyToMerge(), new Map([["A", "canceled"]])), /A's ticket is closed in the tracker/],
    ["a workspace still open", readyToMerge({ workspace: "w1" }), /A's workspace is open/],
  ];
  for (const [why, queue, reason] of refused) {
    const key = why === "a run not on the board" ? "Z" : "A";
    assert.throws(() => respond(queue, key, 9), reason, why);
  }
});

test("A11-125: Respond to review on a run the board handed back at its cap for a conflict (one it does not watch, since A11-495: here one that crashed) carries the conflict lines, and a retry keeps them while no other round does", () => {
  const conflict = "https://github.com/x/app/pull/1 conflicts with its base branch main.";
  const unwatched = () => endedWith({ kind: "crashed", reason: "gone" }, { review: [pr], pullStates: { [pr.url]: "open" }, rounds: 3 });
  const handed = checkRound(unwatched(), "A", conflict, 9, {});
  assert.match(entryOfA(handed).handedBack ?? "", /The latest: https:\/\/github\.com\/x\/app\/pull\/1 conflicts with its base branch main\./);
  const asked = entryOfA(respond(handed, "A", 10));
  assert.deepEqual([asked.asked, asked.conflict, asked.handedBack], [true, conflict, undefined], "the round names the conflict it answers");
  const crashed = finish(markRunning(markStarting(respond(handed, "A", 10), "A", 10), "A", "w2", "w2:p1"), "A", { kind: "crashed", reason: "x" }, 11);
  assert.equal(entryOfA(retry(crashed, "A", 12)).conflict, conflict, "a retried round keeps the conflict it answers");
  const checked = entryOfA(respond(checkRound(unwatched(), "A", "a failing check", 9, {}), "A", 10));
  assert.equal(checked.conflict, undefined, "a check that fails is no conflict, so the round has none");
  assert.equal(entryOfA(feedbackRound(readyToMerge({ conflict }), "A", "a board round", 9)).conflict, undefined, "a board round drops it");
  assert.equal(entryOfA(approve(endedWith({ kind: "draft-pr", prs: [pr] }, { pullStates: { [pr.url]: "open" }, conflict }), "A", 9)).conflict, undefined, "an approved round drops it");
});

test("a review round that failed is retried as the same round: its feedback, its asking and its count of the board's own rounds stay", () => {
  const round = feedbackRound(readyToMerge({ rounds: 1 }), "A", "f", 9);
  const crashed = finish(markRunning(markStarting(round, "A", 10), "A", "w2", "w2:p1"), "A", { kind: "crashed", reason: "x" }, 11);
  const retried = entryOfA(retry(crashed, "A", 12));
  assert.deepEqual([retried.feedback, retried.rounds, retried.review], ["f", 2, [pr]], "the cap cannot be escaped by a retry");
  const asked = respond(readyToMerge(), "A", 9);
  const failed = finish(markRunning(markStarting(asked, "A", 10), "A", "w2", "w2:p1"), "A", { kind: "crashed", reason: "x" }, 11);
  assert.equal(entryOfA(retry(failed, "A", 12)).asked, true);
});

test("Publish posts each ticked run once, and a run queued for another round while it posts is still Published", () => {
  assert.deepEqual(queuePublish(readyToMerge(), ["A", "A"], 36).publish?.prs, [pr], "a run ticked twice is posted once");
  const publishing = markPublishRunning(markPublishStarting(queuePublish(readyToMerge(), ["A"], 36), 37), "w9", "w9:p1");
  const meanwhile = respond(publishing, "A", 40);
  assert.deepEqual(entryOfA(publishDone(meanwhile, ["https://slack/1"], 50)).published, { link: "https://slack/1", at: 50 });
});

test("a ready pull request run is not approved: approve changes nothing, since only a draft waits for an Approve", () => {
  const pr = { repo: "nbl-ui-netbox", url: "https://github.com/x/nbl-ui-netbox/pull/1" };
  const ready = endedWith({ kind: "ready-pr", prs: [pr] }, { pullStates: { [pr.url]: "open" } });
  assert.equal(approve(ready, "A", 9), ready, "the same queue back");
  assert.equal(ready.entries.find((e) => e.ticket.key === "A")?.outcome?.kind, "ready-pr");
});

test("dismiss takes a finished run off the board, and leaves a queued, live, parked or being-published one where it is", () => {
  let queue = resumeQueue(enqueue(emptyQueue(2), [ticket("A"), ticket("B"), ticket("C")], choice, 1));
  queue = markRunning(markStarting(queue, "A", 2), "A", "w1", "w1:p1");
  assert.equal(dismiss(queue, "A"), queue, "a live run is Stop's");
  assert.equal(dismiss(queue, "B"), queue, "a queued run is Remove's");
  queue = park(queue, "A", { kind: "needs-human", reason: "which colour?" }, 5);
  assert.equal(dismiss(queue, "A"), queue, "a parked run's workspace is closed first, so no workspace is left with no run to close it");
  queue = unpark(queue, "A");
  assert.deepEqual(keys(dismiss(queue, "A")), ["B", "C"], "once closed, it goes");
  queue = finish(markRunning(markStarting(queue, "B", 6), "B", "w2", "w2:p1"), "B", { kind: "checked", reason: "already fixed" }, 8);
  assert.deepEqual(keys(dismiss(queue, "B")), ["A", "C"], "a checked run is dismissed like any other");
  assert.equal(dismiss(queue, "NOPE"), queue);
});

test("a checked run is not retried: a second worker would check the same thing again", () => {
  let queue = resumeQueue(enqueue(emptyQueue(1), [ticket("A")], choice, 1));
  queue = finish(markRunning(markStarting(queue, "A", 2), "A", "w1", "w1:p1"), "A", { kind: "checked", reason: "nothing to change" }, 5);
  assert.equal(retry(queue, "A", 9), queue);
  assert.deepEqual(queue.entries[0].outcome, { kind: "checked", reason: "nothing to change" });
});

test("a run the publish run under way is posting is not dismissed until the publish run has ended", () => {
  const publishing = queuePublish(readyToMerge(), ["A"], 36);
  assert.equal(dismiss(publishing, "A"), publishing);
  assert.deepEqual(keys(dismiss(publishDone(publishing, ["https://slack/1"], 40), "A")), ["B"]);
});

test("A11-76: the queue refuses a parent, a ticket with open sub-issues, whole and naming why, and takes it once its sub-issues are all done", () => {
  const epic = { ...ticket("A11-24"), children: ["A11-25", "A11-26"] };
  const before = enqueue(emptyQueue(3), [ticket("A")], choice, 1);
  assert.throws(() => enqueue(before, [ticket("B"), epic], choice, 2),
    /^Error: A11-24 has 2 open sub-issues \(A11-25, A11-26\): a parent is not queued, because it has nothing of its own to build\. Queue its children instead$/);
  assert.throws(() => refuseParents([{ ...ticket("A11-9"), children: ["A11-10"] }]), /A11-9 has 1 open sub-issue \(A11-10\)/);
  const settled = enqueue(before, [ticket("B"), { ...epic, children: [] }], choice, 2);
  assert.deepEqual(keys(settled), ["A", "B", "A11-24"], "an epic whose sub-issues are all done or canceled is queued as any ticket is");
  assert.deepEqual(keys(enqueue(before, [ticket("C")], choice, 2)), ["A", "C"], "a ticket read before sub-issues were (no children field) is ordinary");
});

test("A11-76: a parent's children are queued in their blocking order, siblings first, and by identifier where nothing orders them", () => {
  const blockers = new Map([["A11-25", [{ key: "A11-27" }]], ["A11-27", [{ key: "A11-26" }, { key: "OTHER-1" }]], ["A11-26", []]]);
  assert.deepEqual(childOrder(["A11-25", "A11-26", "A11-27", "A11-100"], blockers), { keys: ["A11-26", "A11-27", "A11-25", "A11-100"], note: null },
    "A11-26 blocks A11-27, which blocks A11-25; a blocker that is not a sibling orders nothing; A11-100 is free and last by identifier");
  const queued = enqueue(emptyQueue(3), childOrder(["A11-25", "A11-26", "A11-27"], blockers).keys.map(ticket), choice, 1);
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
  let queue = resumeQueue(enqueue(emptyQueue(5), [ticket("A"), ticket("B"), ticket("C")], choice, 1));
  assert.equal(liveRunCount(queue), 0, "queued is not live");
  queue = markRunning(markStarting(queue, "A", 2), "A", "w1", "w1:p1");
  queue = markStarting(queue, "B", 3);
  assert.equal(liveRunCount(queue), 2);
  queue = { ...queue, entries: queue.entries.map((e) => (e.ticket.key === "A" || e.ticket.key === "C" ? { ...e, phase: "running" as const, batch: "b1" } : e)) };
  assert.equal(liveRunCount(queue), 2, "A and C are one batch's run");
  queue = { ...queue, publish: { id: "p1", keys: [], prs: [], phase: "running", queuedAt: 4 } };
  assert.equal(liveRunCount(queue), 3);
  queue = finish(queue, "B", { kind: "stopped" }, 5);
  assert.equal(liveRunCount({ ...queue, publish: { ...queue.publish!, phase: "finished" } }), 1);
});

test("A11-80: a working note keeps a running run running; only a newer one replaces it, and the outcome the run ends on drops it", () => {
  const running = runningA();
  const noted = noteWorking(running, "A", "the roll is still running", 50, 60);
  const firstEntry = (q: Queue) => q.entries[0];
  assert.deepEqual([firstEntry(noted).phase, firstEntry(noted).working], ["running", { reason: "the roll is still running", at: 50, idleSince: 60 }]);
  assert.deepEqual(firstEntry(noteWorking(noted, "A", "again", 50, 99)).working, firstEntry(noted).working, "the same file read again changes nothing");
  assert.deepEqual(firstEntry(noteWorking(noted, "A", "the second play is running", 70, 80)).working, { reason: "the second play is running", at: 70, idleSince: 80 });
  const ended = finish(noted, "A", { kind: "draft-pr", prs: [] }, 90);
  assert.deepEqual([firstEntry(ended).phase, firstEntry(ended).working], ["finished", undefined], "the outcome it ended on replaces the note");
  assert.equal(firstEntry(noteWorking(ended, "A", "late", 95, 96)).working, undefined, "a working outcome never touches a run that is not running");
});

test("A11-80: a working run idle with no newer outcome for the stall time is marked stalled, and working again clears the clock", () => {
  const running = runningA();
  const stall = 30 * 60_000;
  const noted = noteWorking(running, "A", "the roll is still running", 50, 1000);
  const note = (q: Queue) => q.entries[0].working;
  assert.equal(note(watchWorking(noted, "A", "idle", 1000 + stall - 1, stall))?.stalled, undefined, "not yet");
  const stalled = watchWorking(noted, "A", "idle", 1000 + stall, stall);
  assert.equal(note(stalled)?.stalled, true);
  assert.equal(stalled.entries[0].phase, "running", "a stall ends nothing");
  const woke = watchWorking(stalled, "A", "working", 1000 + stall + 5, stall);
  assert.deepEqual(note(woke), { reason: "the roll is still running", at: 50 }, "its work woke it: no idle clock, no stall");
  assert.equal(note(watchWorking(woke, "A", "idle", 1000 + stall + 10, stall))?.idleSince, 1000 + stall + 10, "idle again starts the clock again");
  assert.deepEqual(watchWorking(running, "A", "idle", 1e9, stall), running, "a run with no note has no stall");
});

test("A11-85: an idle working run with no background work is stalled by background work gone once BACKGROUND_GONE_MS has passed, and resumed once", () => {
  const stall = 30 * 60_000;
  const noted = workingA();
  const note = (q: Queue) => q.entries[0].working;
  const none = (q: Queue, now: number) => watchWorking(q, "A", "idle", now, stall, "none");
  const first = none(noted, 1000);
  assert.deepEqual(note(first), { reason: "the roll is still running", at: 50, idleSince: 1000, noBackgroundSince: 1000 }, "the gone clock starts");
  assert.equal(note(none(first, 1000 + BACKGROUND_GONE_MS - 1))?.stalled, undefined, "not before the time");
  const gone = none(first, 1000 + BACKGROUND_GONE_MS);
  assert.deepEqual([note(gone)?.stalled, note(gone)?.stallReason, note(gone)?.resumed], [true, BACKGROUND_GONE, true], "stalled, and resumed");
  assert.equal(gone.entries[0].phase, "running", "a stall ends nothing");
  assert.equal(note(none(gone, 1000 + BACKGROUND_GONE_MS * 2))?.resumed, true, "still resumed, not again");
});

test("HEY-94: an undeclared wait is over once its transcript shows no background work for BACKGROUND_GONE_MS", () => {
  const first = readA(waitingOnShell(), 1000, "over");
  assert.deepEqual([noteOfA(first)?.waiting, noteOfA(first)?.stalled, noteOfA(first)?.noBackgroundSince], [true, undefined, 1000], "the gone clock starts, and the run is still waiting");
  const inside = readA(first, 1000 + BACKGROUND_GONE_MS - 1, "over");
  assert.deepEqual([noteOfA(inside)?.waiting, noteOfA(inside)?.stalled, noteOfA(inside)?.resumed], [true, undefined, undefined], "inside the grace: waiting, not stalled, not resumed");
  const gone = readA(inside, 1000 + BACKGROUND_GONE_MS, "over");
  assert.deepEqual([noteOfA(gone)?.waiting, noteOfA(gone)?.stalled, noteOfA(gone)?.stallReason, noteOfA(gone)?.resumed], [undefined, true, BACKGROUND_GONE, true], "POSITIVE: after the grace it is stalled, resumed, and no longer waiting");
  assert.equal(runStatus(gone.entries[0]), "working", "In progress, not Waiting");
  assert.equal(workingNote(gone.entries[0])?.text, "Stalled: background work gone since it said: the check is running", "and the card says so");
  assert.equal(gone.entries[0].phase, "running", "a stall ends nothing");
});

test("HEY-94: a run stalled by its transcript stays stalled and is not woken late, and work seen live again clears the stall", () => {
  const gone = readA(readA(waitingOnShell(), 1000, "over"), 1000 + BACKGROUND_GONE_MS, "over");
  const later = readA(gone, 1000 + BACKGROUND_GONE_MS * 10, "over");
  assert.deepEqual([noteOfA(later)?.waiting, noteOfA(later)?.stalled, noteOfA(later)?.woke], [undefined, true, undefined], "it stays stalled, with no late wake of its own");
  const live = readA(gone, 1000 + BACKGROUND_GONE_MS + 1, "live");
  assert.deepEqual([noteOfA(live)?.waiting, noteOfA(live)?.stalled, noteOfA(live)?.resumed], [true, undefined, undefined], "work seen live again clears the stall: the run waits on it");
});

test("HEY-94: CONTROL: a pane read of none, or no read at all, keeps an undeclared wait waiting until its deadline", () => {
  for (const pane of ["none", null] as const) {
    const control = readA(readA(waitingOnShell(), 1000, pane), 1000 + BACKGROUND_GONE_MS * 5, pane);
    assert.deepEqual([noteOfA(control)?.waiting, noteOfA(control)?.stalled], [true, undefined], `a pane read of ${pane}, as A11-236 has it`);
  }
});

test("A11-85: a shell or a Monitor on the pane clears the gone mark, and a pane that cannot be read changes nothing of it", () => {
  const running = runningA();
  const noted = noteWorking(running, "A", "the roll is still running", 50, 1000);
  const note = (q: Queue) => q.entries[0].working;
  const started = watchWorking(noted, "A", "idle", 1000, 30 * 60_000, "none");
  const gone = watchWorking(started, "A", "idle", 1000 + BACKGROUND_GONE_MS, 30 * 60_000, "none");
  assert.equal(note(gone)?.stalled, true, "POSITIVE: the run is stalled before the live work is seen");
  const live = watchWorking(gone, "A", "idle", 1000 + BACKGROUND_GONE_MS + 1, 30 * 60_000, "live");
  assert.deepEqual(note(live), { reason: "the roll is still running", at: 50, idleSince: 1000, waiting: true }, "live work clears the stall, the gone clock and the resume, and the run is waiting on it");
  const unread = watchWorking(noted, "A", "idle", 1000 + BACKGROUND_GONE_MS * 5, 30 * 60_000, null);
  assert.deepEqual(note(unread), { reason: "the roll is still running", at: 50, idleSince: 1000 }, "a pane that cannot be read: the idle clock alone");
});

test("A11-85: a newer working note keeps the resume, so the worker is not prompted twice, and working status clears the stall but not the resume", () => {
  const running = runningA();
  const note = (q: Queue) => q.entries[0].working;
  const started = watchWorking(noteWorking(running, "A", "first", 50, 1000), "A", "idle", 1000, 30 * 60_000, "none");
  const gone = watchWorking(started, "A", "idle", 1000 + BACKGROUND_GONE_MS, 30 * 60_000, "none");
  assert.equal(note(gone)?.resumed, true, "POSITIVE: resumed once the gone time has passed");
  const again = noteWorking(gone, "A", "second", 70, 2000);
  assert.deepEqual(note(again), { reason: "second", at: 70, idleSince: 2000, resumed: true }, "the resume outlasts a newer note");
  const woke = watchWorking(gone, "A", "working", 2001, 30 * 60_000, "none");
  assert.deepEqual(note(woke), { reason: "first", at: 50, resumed: true }, "working clears the stall and the gone clock, and keeps the resume");
});

test("A11-236: an idle run whose pane shows live background work is waiting, not stalled, past the idle clock and up to the three-hour bound", () => {
  const stall = 30 * MINUTE;
  const noted = noteWorking(runningA(), "A", "two shells are running", 1000, 1000);
  const note = (q: Queue) => q.entries[0].working;
  const idle = (now: number) => note(watchWorking(noted, "A", "idle", now, stall, "live"));
  assert.deepEqual([idle(1000 + 31 * MINUTE)?.waiting, idle(1000 + 31 * MINUTE)?.stalled], [true, undefined], "31 minutes idle with shells: waiting, not stalled");
  assert.deepEqual([idle(1000 + 3 * HOUR - 1)?.waiting, idle(1000 + 3 * HOUR - 1)?.stalled], [true, undefined], "just inside three hours: still waiting");
  const control = note(watchWorking(noted, "A", "idle", 1000 + 31 * MINUTE, stall, null));
  assert.deepEqual([control?.waiting, control?.stalled], [undefined, true], "CONTROL: the same idle time with an unreadable pane stalls, as it always did");
});

test("A11-236: past three hours with live work and no named job, the worker is woken once, and the run is stalled only after tickets.stallMinutes more idle, saying its background work was still running", () => {
  const noted = noteWorking(runningA(), "A", "two shells are running", 1000, 1000);
  const late = watchWorking(noted, "A", "idle", 1000 + 3 * HOUR, 30 * MINUTE, "live").entries[0].working;
  assert.deepEqual([late?.stalled, late?.waiting, late?.woke], [undefined, undefined, { at: 1000 + 3 * HOUR, why: "late" }], "at the bound: woken once, not stalled yet");
  const later = watchWorking(watchWorking(noted, "A", "idle", 1000 + 3 * HOUR, 30 * MINUTE, "live"), "A", "idle", 1000 + 3 * HOUR + 30 * MINUTE, 30 * MINUTE, "live").entries[0].working;
  assert.deepEqual([later?.stalled, later?.woke], [true, { at: 1000 + 3 * HOUR, why: "late" }], "stalled once the grace has passed, and the wake is not set again");
  assert.equal(later?.stallReason, `waited past ${new Date(1000 + 3 * HOUR).toISOString()} with its background work still running`);
});

test("A11-236: a note that names a job is waiting inside its bound even with a pane that shows none, and the worker is prompted once, not stalled", () => {
  const noted = noteWorking(runningA(), "A", "the fleet capture runs", 1000, 1000, { waitingOn: "the fleet capture on three boxes" });
  const note = (q: Queue) => q.entries[0].working;
  const first = watchWorking(noted, "A", "idle", 1000, 30 * MINUTE, "none");
  const gone = watchWorking(first, "A", "idle", 1000 + BACKGROUND_GONE_MS, 30 * MINUTE, "none");
  assert.deepEqual([note(gone)?.waiting, note(gone)?.stalled, note(gone)?.resumed], [true, undefined, true], "waiting, not stalled, and resumed once");
  const hour = watchWorking(gone, "A", "idle", 1000 + HOUR, 30 * MINUTE, "none");
  assert.deepEqual([note(hour)?.waiting, note(hour)?.stalled], [true, undefined], "an hour in: the idle clock does not stall it");
  const unread = note(watchWorking(noted, "A", "idle", 1000 + HOUR, 30 * MINUTE, null));
  assert.deepEqual([unread?.waiting, unread?.stalled], [true, undefined], "an unreadable pane: the declared wait still counts");
});

test("A11-236: past its until, a run that named a job is woken once and then stalled after the grace, and the reason names the job and the deadline", () => {
  const until = Date.parse("2026-10-24T23:00:00Z");
  const at = until - 2 * HOUR;
  const noted = noteWorking(runningA(), "A", "the fleet capture runs", at, at, { waitingOn: "the fleet capture on three boxes", until });
  const note = (q: Queue, now: number, background: "live" | "none" | null = "live") => watchWorking(q, "A", "idle", now, 30 * MINUTE, background);
  assert.equal(note(noted, until - 1).entries[0].working?.waiting, true, "inside until");
  const expired = note(noted, until);
  assert.deepEqual([expired.entries[0].working?.stalled, expired.entries[0].working?.waiting, expired.entries[0].working?.woke], [undefined, undefined, { at: until, why: "late" }], "at until: woken, not stalled");
  for (const background of ["live", null, "none"] as const) {
    const stalled = note(note(noted, until, background), until + 30 * MINUTE, background).entries[0].working;
    assert.equal(stalled?.stallReason, "waited past 2026-10-24T23:00:00.000Z on the fleet capture on three boxes", `stalled after the grace with a pane that reads ${background}`);
  }
});

test("A11-236: until replaces the three-hour default, longer or shorter, and a newer working note starts the bound again", () => {
  const stall = 30 * MINUTE;
  const longer = noteWorking(runningA(), "A", "r", 0, 0, { waitingOn: "job", until: 5 * HOUR });
  const at = (q: Queue, now: number) => watchWorking(q, "A", "idle", now, stall, "live").entries[0].working;
  assert.deepEqual([at(longer, 4 * HOUR)?.waiting, at(longer, 4 * HOUR)?.stalled], [true, undefined], "an until five hours out: still waiting at four");
  const shorter = noteWorking(runningA(), "A", "r", 0, 0, { waitingOn: "job", until: HOUR });
  assert.deepEqual([at(shorter, HOUR)?.woke?.why, at(shorter, HOUR)?.waiting], ["late", undefined], "an until one hour out: the bound is passed at one hour, not three");
  const stalled = watchWorking(shorter, "A", "idle", HOUR, stall, "live");
  const renewed = noteWorking(stalled, "A", "still running", 2 * HOUR, 2 * HOUR, { waitingOn: "job" });
  assert.deepEqual([at(renewed, 4 * HOUR)?.waiting, at(renewed, 4 * HOUR)?.stalled], [true, undefined], "a newer outcome counts the three hours from its own time");
});

test("A11-236: an until at or before the outcome's own time is the bound as written: the worker is woken at its first idle tick, and the stall that follows names the job and that time", () => {
  const at = Date.parse("2026-10-25T08:00:00Z");
  const past = Date.parse("2026-01-01T12:00:00Z");
  const idle = (until: number, now: number) => watchWorking(noteWorking(runningA(), "A", "r", at, at, { waitingOn: "job", until }), "A", "idle", now, 30 * MINUTE, "live").entries[0].working;
  assert.equal(idle(past, at + MINUTE)?.woke?.why, "late", "an until before the file: woken at once");
  const stalled = watchWorking(watchWorking(noteWorking(runningA(), "A", "r", at, at, { waitingOn: "job", until: past }), "A", "idle", at + MINUTE, 30 * MINUTE, "live"), "A", "idle", at + MINUTE + 30 * MINUTE, 30 * MINUTE, "live").entries[0].working;
  assert.equal(stalled?.stallReason, "waited past 2026-01-01T12:00:00.000Z on job", "naming the job and the until it gave");
  assert.deepEqual([idle(at, at - 1)?.waiting, idle(at, at)?.woke?.why], [true, "late"], "an until equal to the file's time ends the wait at that time");
});

test("A11-236: working status clears waiting along with the idle clock and the stall, and a note without a job or live work takes the idle clock as before", () => {
  const noted = noteWorking(runningA(), "A", "r", 50, 1000, { waitingOn: "job" });
  const waiting = watchWorking(noted, "A", "idle", 2000, 30 * MINUTE, "live");
  assert.equal(waiting.entries[0].working?.waiting, true);
  const woke = watchWorking(waiting, "A", "working", 3000, 30 * MINUTE, "live").entries[0].working;
  assert.deepEqual(woke, { reason: "r", at: 50, waitingOn: "job" }, "awake: no idle clock, no waiting");
  const plain = watchWorking(noteWorking(runningA(), "A", "r", 50, 1000), "A", "idle", 1000 + 30 * MINUTE, 30 * MINUTE, "none").entries[0].working;
  assert.equal(plain?.stalled, true, "no job and no live work: the idle clock stalls it");
  assert.equal(plain?.waiting, undefined);
});

// A11-82: runs that share a path in one repository start in turn, and a review round keeps the footprint of the run it continues.
test("A11-82: runs that share a path in one repository start in turn: the earlier one starts and the later waits for it, while disjoint and other-repository runs start together", () => {
  const queued = resumeQueue(enqueue(emptyQueue(4), [ticket("A"), ticket("B"), ticket("C"), ticket("D")], choice, 1));
  const queue = recordPaths(queued, new Map([["A", ["app:src/pool.ts"]], ["B", ["app:src/"]], ["C", ["lib:src/pool.ts"]], ["D", ["app:docs/"]]]));
  assert.deepEqual(nextStarts(queue, 0, 14).map((e) => e.ticket.key), ["A", "C", "D"], "B shares src/pool.ts with A, and waits for it in this pass");
  const running = markRunning(markStarting(queue, "A", 2), "A", "w1", "w1:p1");
  assert.deepEqual(nextStarts(running, 0, 14).map((e) => e.ticket.key), ["C", "D"], "with A live, B is held, and the rest start");
  assert.equal(runStatus(running.entries.find((e) => e.ticket.key === "B")!, running.entries), "blocked", "B shows Blocked");
  const reviewed = finish(running, "A", { kind: "draft-pr", prs: [pr] }, 3);
  const open = { ...reviewed, entries: reviewed.entries.map((e) => (e.ticket.key === "A" ? { ...e, pullStates: { [pr.url]: "open" as const }, pullFiles: { [pr.url]: ["src/pool.ts"] } } : e)) };
  assert.deepEqual(nextStarts(open, 0, 14).map((e) => e.ticket.key), ["C", "D"], "a finished run with a pull request open still holds its path");
  const merged = { ...open, entries: open.entries.map((e) => (e.ticket.key === "A" ? { ...e, pullStates: { [pr.url]: "merged" as const } } : e)) };
  assert.deepEqual(nextStarts(merged, 0, 14).map((e) => e.ticket.key), ["B", "C", "D"], "once its pull request merges, B starts");
});

// A11-125: a run that has just ended with a pull request open holds its files from that moment, and while they are unread it holds its repository.
test("A11-125: a finished run with a pull request whose files are not read yet holds its repository, and holds only its files once they are read", () => {
  const queued = resumeQueue(enqueue(emptyQueue(4), [ticket("A"), ticket("B"), ticket("C"), ticket("D")], choice, 1));
  const queue = recordPaths(queued, new Map([["A", ["app:src/plan.ts"]], ["B", ["app:src/other.ts"]], ["C", ["lib:src/pool.ts"]], ["D", ["app:docs/"]]]));
  const ended = finish(markRunning(markStarting(queue, "A", 2), "A", "w1", "w1:p1"), "A", { kind: "draft-pr", prs: [pr] }, 3);
  const open = (fields: Record<string, unknown>) => ({ ...ended, entries: ended.entries.map((e) => (e.ticket.key === "A" ? { ...e, pullStates: { [pr.url]: "open" as const }, ...fields } : e)) });
  assert.deepEqual(nextStarts(open({}), 0, 14).map((e) => e.ticket.key), ["C"], "unread: B and D share its repository, and wait for the watch");
  assert.equal(runStatus(open({}).entries.find((e) => e.ticket.key === "D")!, open({}).entries), "blocked", "D shows Blocked");
  assert.equal(waitNote(open({}).entries.find((e) => e.ticket.key === "B")!, open({}).entries), "Waits on A #1: its changed files are not read yet");
  assert.deepEqual(nextStarts(open({ pullFiles: { [pr.url]: ["README.md"] } }), 0, 14).map((e) => e.ticket.key), ["B", "C", "D"], "read: only what it changes holds, and B and D start");
});

// A11-125: a run whose plan could not be downloaded takes no slot another run could use, and the read that finds its plan clears why it waits.
test("A11-125: a run whose plan could not be downloaded takes no slot, and the read that finds its plan clears why it waits", () => {
  const failing = recordPathsFailure(resumeQueue(enqueue(emptyQueue(1), [ticket("A"), ticket("B")], choice, 1)), new Map([["A", "the link is gone"]]));
  const withB = recordPaths(failing, new Map([["B", ["app:src/b.ts"]]]));
  assert.deepEqual(nextStarts(withB, 0, 14).map((e) => e.ticket.key), ["B"], "A is passed over, and B takes the one slot");
  assert.equal(recordPaths(withB, new Map([["A", ["app:src/a.ts"]]])).entries[0].pathsFailure, undefined, "read, its failure is cleared");
  assert.deepEqual(recordPaths(withB, new Map([["A", ["app:src/a.ts"]]])).entries[0].paths, ["app:src/a.ts"]);
  assert.equal(recordPathsFailure(recordPaths(withB, new Map([["A", ["app:src/a.ts"]]])), new Map([["A", "again"]])).entries[0].pathsFailure, "again", "and a later failure is recorded");
});

// A11-125: Start anyway passes a queued run's overlap, records it, and keeps the record through a start, a finish, a retry and a review round.
test("A11-125: Start anyway passes a run's overlap and the record survives a start, a finish, a retry and a review round", () => {
  const queued = recordPaths(resumeQueue(enqueue(emptyQueue(3), [ticket("A"), ticket("B")], choice, 1)), new Map([["A", ["app:src/pool.ts"]], ["B", ["app:src/"]]]));
  const running = markRunning(markStarting(queued, "A", 2), "A", "w1", "w1:p1");
  const entryB = () => running.entries.find((e) => e.ticket.key === "B")!;
  assert.deepEqual(runActions(entryB(), undefined, running.entries), ["start-anyway", "remove"], "Blocked on the overlap, it is offered Start anyway beside Remove");
  assert.throws(() => startAnyway(running, "A", 5), /A is not queued/, "a run that is not queued has no overlap to start past");
  const passed = startAnyway(running, "B", 5);
  assert.deepEqual(passed.entries.find((e) => e.ticket.key === "B")?.overlapOverride, { holder: "A", pull: null, path: "src/", at: 5 }, "the overlap it passed is recorded");
  assert.deepEqual(nextStarts(passed, 0, 14).map((e) => e.ticket.key), ["B"], "it starts now, beside A");
  const started = markRunning(markStarting(passed, "B", 6), "B", "w2", "w2:p2");
  assert.equal(started.entries.find((e) => e.ticket.key === "B")?.overlapOverride?.holder, "A", "a start keeps it");
  const crashed = finish(started, "B", { kind: "crashed", reason: "x" }, 7);
  const retried = retry(crashed, "B", 8);
  assert.equal(retried.entries.find((e) => e.ticket.key === "B")?.overlapOverride, undefined, "a retry starts over: an overlap is checked again, and not passed silently");
  assert.equal(feedbackRound(readyToMerge({ overlapOverride: { holder: "A", pull: null, path: "src/", at: 5 } }), "A", "f", 9).entries.find((e) => e.ticket.key === "A")?.overlapOverride?.holder,
    "A", "a review round keeps it");
  const reviewing = feedbackRound(readyToMerge(), "A", "f", 9);
  assert.equal(reviewing.entries.find((e) => e.ticket.key === "A")?.pullFiles, undefined, "a review round whose files are not read yet");
  const withB = recordPaths(reviewing, new Map([["B", ["app:src/b.ts"]]]));
  assert.ok(nextStarts(resumeQueue(withB), 0, 14).some((e) => e.ticket.key === "B"), "a review round holds no repository until its parent is read: B starts");
});

test("A11-125: Start anyway is refused for a run that is not queued, that overlaps nothing, or that waits on a ticket", () => {
  const queued = recordPaths(resumeQueue(enqueue(emptyQueue(3), [ticket("A"), ticket("B"), ticket("C")], choice, 1)), new Map([["A", ["app:src/pool.ts"]], ["B", ["app:docs/"]], ["C", ["app:src/"]]]));
  const running = markRunning(markStarting(queued, "A", 2), "A", "w1", "w1:p1");
  assert.throws(() => startAnyway(running, "B", 5), /nothing overlaps B now, so there is no overlap to start past/, "B shares no path with A");
  const blocked = recordBlockers(running, new Map([["C", [{ key: "Z", state: "started", status: "In Progress", pulls: {} }]]]));
  assert.throws(() => startAnyway(blocked, "C", 5), /C waits on a ticket or its plan/, "C also waits on Z as a ticket, which Start anyway does not pass");
  assert.deepEqual(runActions(blocked.entries.find((e) => e.ticket.key === "C")!, undefined, blocked.entries), ["remove"], "so it is not offered");
});

test("A11-117: two queued runs in one repository start together up to the queue's limit when their source files differ, and a run that shares eslint.config.ts waits", () => {
  const scaffold = ["app:.acceptance/", "app:.changeset/"];
  const paths = (...files: string[]) => new Map([["A", [...scaffold, ...files]], ["B", [...scaffold, ...files]]]);
  const two = recordPaths(resumeQueue(enqueue(emptyQueue(2), [ticket("A"), ticket("B")], choice, 1)), new Map([["A", [...scaffold, "app:src/a.ts"]], ["B", [...scaffold, "app:src/b.ts"]]]));
  assert.deepEqual(nextStarts(two, 0, 14).map((e) => e.ticket.key), ["A", "B"], "both start at once");
  assert.deepEqual(two.entries.map((e) => waitNote(e, two.entries)), [null, null], "neither waits on the scaffolding");
  const one = recordPaths(resumeQueue(enqueue(emptyQueue(1), [ticket("A"), ticket("B")], choice, 1)), new Map([["A", [...scaffold, "app:src/a.ts"]], ["B", [...scaffold, "app:src/b.ts"]]]));
  assert.deepEqual(nextStarts(one, 0, 14).map((e) => e.ticket.key), ["A"], "the queue's limit still holds the second");
  const shared = recordPaths(resumeQueue(enqueue(emptyQueue(2), [ticket("A"), ticket("B")], choice, 1)), paths("app:eslint.config.ts"));
  assert.deepEqual(nextStarts(shared, 0, 14).map((e) => e.ticket.key), ["A"], "B shares eslint.config.ts with A, so it waits for A in this pass");
  const running = markRunning(markStarting(shared, "A", 2), "A", "w1", "w1:p1");
  assert.equal(waitNote(running.entries[1], running.entries), "Waits on A: both touch eslint.config.ts", "and the board names the shared file, not the directories");
});

test("A11-82: tickets of one batch whose plans share a path are held against each other: the earlier starts and the later waits", () => {
  const queued = resumeQueue(enqueue(emptyQueue(3), [ticket("A"), ticket("B")], choice, 1));
  const batched = { ...queued, entries: queued.entries.map((e) => ({ ...e, batch: "b1" })) };
  const queue = recordPaths(batched, new Map([["A", ["app:src/a.ts"]], ["B", ["app:src/a.ts"]]]));
  assert.deepEqual(nextStarts(queue, 0, 14).map((e) => e.ticket.key), ["A"], "a shared batch is no reason to start both");
});
