/**
 * Planned tickets that name one repository and no file each claim all of it, so a later one waits for an earlier one to push a branch it can stack on, in a pass of its own.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { present } from "../../../lib/present.ts";
import { runActions } from "../../board-view/pull-status-and-notes/run-actions.ts";
import { runStatus } from "../../board-view/pull-status-and-notes/status-and-holds.ts";
import { waitNote } from "../../board-view/pull-status-and-notes/waits-text.ts";
import { emptyQueue } from "../../queue-store/queue.ts";
import { nextStarts } from "../../queue-store/queue/starts.ts";
import { retry } from "../person-actions/queue-retry.ts";
import { enqueue } from "../queue-entries-and-outcomes.ts";
import { choice, endedWith, entryOfA, pr, queuedA, readyToMerge, ticket } from "../queue-fixture.ts";
import { feedbackRound, finish, isPathsUnread, markRunning, markStarting, recordBlockers, recordPaths, recordPathsFailure, recordPullFiles, resumeQueue, startAnyway, unreadPaths } from "../queue-transitions.ts";

test("A11-82: runs that share a path in one repository start in turn: the earlier one starts and the later waits for it, while disjoint and other-repository runs start together", () => {
  const queued = resumeQueue(enqueue(emptyQueue(4), [ticket("A"), ticket("B"), ticket("C"), ticket("D")], { choice, now: 1 }));
  const queue = recordPaths(queued, new Map([["A", ["app:src/pool.ts", "app:src/queue.ts"]], ["B", ["app:src/"]], ["C", ["lib:src/pool.ts"]], ["D", ["app:config/"]]]));
  assert.deepEqual(nextStarts(queue, { load: 0, cores: 14 }).map((entry) => entry.ticket.key), ["A", "C", "D"], "B shares src/pool.ts with A, and waits for it in this pass");
  const running = markRunning(markStarting(queue, "A", { now: 2 }), "A", { workspace: "w1", pane: "w1:p1" });
  assert.deepEqual(nextStarts(running, { load: 0, cores: 14 }).map((entry) => entry.ticket.key), ["C", "D"], "with A live, B is held, and the rest start");
  const runningQueueEntry = present(running.entries.find((entry) => entry.ticket.key === "B"), "the running queue entry of ticket B");
  assert.equal(runStatus(runningQueueEntry, running.entries), "blocked", "B shows Blocked");
  const reviewed = finish(running, "A", { outcome: { kind: "draft-pr", prs: [pr] }, now: 3 });
  const open = { ...reviewed, entries: reviewed.entries.map((entry) => (entry.ticket.key === "A" ? { ...entry, pullStates: { [pr.url]: "open" as const }, pullFiles: { [pr.url]: ["src/pool.ts", "src/queue.ts"] } } : entry)) };
  assert.deepEqual(nextStarts(open, { load: 0, cores: 14 }).map((entry) => entry.ticket.key), ["C", "D"], "a finished run with a pull request open still holds its path");
  const merged = { ...open, entries: open.entries.map((entry) => (entry.ticket.key === "A" ? { ...entry, pullStates: { [pr.url]: "merged" as const } } : entry)) };
  assert.deepEqual(nextStarts(merged, { load: 0, cores: 14 }).map((entry) => entry.ticket.key), ["B", "C", "D"], "once its pull request merges, B starts");
});

test("A11-125: a finished run with a pull request whose files are not read yet holds its repository, and holds only its files once they are read", () => {
  const queued = resumeQueue(enqueue(emptyQueue(4), [ticket("A"), ticket("B"), ticket("C"), ticket("D")], { choice, now: 1 }));
  const queue = recordPaths(queued, new Map([["A", ["app:src/plan.ts"]], ["B", ["app:src/other.ts"]], ["C", ["lib:src/pool.ts"]], ["D", ["app:config/"]]]));
  const ended = finish(markRunning(markStarting(queue, "A", { now: 2 }), "A", { workspace: "w1", pane: "w1:p1" }), "A", { outcome: { kind: "draft-pr", prs: [pr] }, now: 3 });
  const open = (fields: Record<string, unknown>) => ({ ...ended, entries: ended.entries.map((entry) => (entry.ticket.key === "A" ? { ...entry, pullStates: { [pr.url]: "open" as const }, ...fields } : entry)) });
  assert.deepEqual(nextStarts(open({}), { load: 0, cores: 14 }).map((entry) => entry.ticket.key), ["C"], "unread: B and D share its repository, and wait for the watch");
  const entryOfTicketD = present(open({}).entries.find((entry) => entry.ticket.key === "D"), "the open-pull queue entry of ticket D");
  assert.equal(runStatus(entryOfTicketD, open({}).entries), "blocked", "D shows Blocked");
  const entryOfTicketB = present(open({}).entries.find((entry) => entry.ticket.key === "B"), "the open-pull queue entry of ticket B");
  assert.equal(waitNote(entryOfTicketB, open({}).entries), "Waits on A #1: its changed files are not read yet; still held: its pull request is not merged");
  assert.deepEqual(nextStarts(open({ pullFiles: { [pr.url]: ["README.md"] } }), { load: 0, cores: 14 }).map((entry) => entry.ticket.key), ["B", "C", "D"], "read: only what it changes holds, and B and D start");
});

test("A11-125: a run whose plan could not be downloaded takes no slot, and the read that finds its plan clears why it waits", () => {
  const enqueued = enqueue(emptyQueue(1), [ticket("A"), ticket("B")], { choice, now: 1 });
  const failing = recordPathsFailure(resumeQueue(enqueued), new Map([["A", "the link is gone"]]));
  const withB = recordPaths(failing, new Map([["B", ["app:src/b.ts"]]]));
  assert.deepEqual(nextStarts(withB, { load: 0, cores: 14 }).map((entry) => entry.ticket.key), ["B"], "A is passed over, and B takes the one slot");
  assert.equal(recordPaths(withB, new Map([["A", ["app:src/a.ts"]]])).entries[0].pathsFailure, undefined, "read, its failure is cleared");
  assert.deepEqual(recordPaths(withB, new Map([["A", ["app:src/a.ts"]]])).entries[0].paths, ["app:src/a.ts"]);
  const laterFailure = recordPaths(withB, new Map([["A", ["app:src/a.ts"]]]));
  assert.equal(recordPathsFailure(laterFailure, new Map([["A", "again"]])).entries[0].pathsFailure, "again", "and a later failure is recorded");
});

test("A11-125: Start anyway passes a run's overlap and the record survives a start, a finish, a retry and a review round", () => {
  const enqueued = enqueue(emptyQueue(3), [ticket("A"), ticket("B")], { choice, now: 1 });
  const queued = recordPaths(resumeQueue(enqueued), new Map([["A", ["app:src/pool.ts"]], ["B", ["app:src/"]]]));
  const running = markRunning(markStarting(queued, "A", { now: 2 }), "A", { workspace: "w1", pane: "w1:p1" });
  const entryB = () => present(running.entries.find((entry) => entry.ticket.key === "B"), "the running queue entry of ticket B");
  assert.deepEqual(runActions(entryB(), undefined, running.entries), ["start-anyway", "remove"], "Blocked on the overlap, it is offered Start anyway beside Remove");
  assert.throws(() => startAnyway(running, "A", 5), /A is not queued/, "a run that is not queued has no overlap to start past");
  const passed = startAnyway(running, "B", 5);
  assert.deepEqual(passed.entries.find((entry) => entry.ticket.key === "B")?.overlapOverride, { holder: "A", pull: null, path: "src/", at: 5 }, "the overlap it passed is recorded");
  assert.deepEqual(nextStarts(passed, { load: 0, cores: 14 }).map((entry) => entry.ticket.key), ["B"], "it starts now, beside A");
  const started = markRunning(markStarting(passed, "B", { now: 6 }), "B", { workspace: "w2", pane: "w2:p2" });
  assert.equal(started.entries.find((entry) => entry.ticket.key === "B")?.overlapOverride?.holder, "A", "a start keeps it");
  const crashed = finish(started, "B", { outcome: { kind: "crashed", reason: "x" }, now: 7 });
  const retried = retry(crashed, "B", { now: 8 });
  assert.equal(retried.entries.find((entry) => entry.ticket.key === "B")?.overlapOverride, undefined, "a retry starts over: an overlap is checked again, and not passed silently");
  assert.equal(feedbackRound(readyToMerge({ overlapOverride: { holder: "A", pull: null, path: "src/", at: 5 } }), "A", { feedback: "f", now: 9 }).entries.find((entry) => entry.ticket.key === "A")?.overlapOverride?.holder,
    "A", "a review round keeps it");
  const reviewing = feedbackRound(readyToMerge(), "A", { feedback: "f", now: 9 });
  assert.equal(reviewing.entries.find((entry) => entry.ticket.key === "A")?.pullFiles, undefined, "a review round whose files are not read yet");
  const withB = recordPaths(reviewing, new Map([["B", ["app:src/b.ts"]]]));
  assert.ok(nextStarts(resumeQueue(withB), { load: 0, cores: 14 }).some((entry) => entry.ticket.key === "B"), "a review round holds no repository until its parent is read: B starts");
});

test("A11-125: Start anyway is refused for a run that is not queued, that overlaps nothing, or that waits on a ticket", () => {
  const enqueued = enqueue(emptyQueue(3), [ticket("A"), ticket("B"), ticket("C")], { choice, now: 1 });
  const queued = recordPaths(resumeQueue(enqueued), new Map([["A", ["app:src/pool.ts"]], ["B", ["app:config/"]], ["C", ["app:src/"]]]));
  const running = markRunning(markStarting(queued, "A", { now: 2 }), "A", { workspace: "w1", pane: "w1:p1" });
  assert.throws(() => startAnyway(running, "B", 5), /nothing overlaps B now, so there is no overlap to start past/, "B shares no path with A");
  const blocked = recordBlockers(running, new Map([["C", [{ key: "Z", state: "started", status: "In Progress", pulls: {} }]]]));
  assert.throws(() => startAnyway(blocked, "C", 5), /C is not held by an overlap alone: Z blocks it in the tracker\. To end the wait now: unlink\(key: "Z", other: "C"/, "C also waits on Z as a ticket, which Start anyway does not pass");
  const blockedQueueEntry = present(blocked.entries.find((entry) => entry.ticket.key === "C"), "the blocked queue entry of ticket C");
  assert.deepEqual(runActions(blockedQueueEntry, undefined, blocked.entries), ["remove"], "so it is not offered");
});

test("A11-117: two queued runs in one repository start together up to the queue's limit when their source files differ, and a run that shares eslint.config.ts waits", () => {
  const scaffold = ["app:.acceptance/", "app:.changeset/"];
  const paths = (...files: string[]) => new Map([["A", [...scaffold, ...files]], ["B", [...scaffold, ...files]]]);
  const enqueuedTwo = enqueue(emptyQueue(2), [ticket("A"), ticket("B")], { choice, now: 1 });
  const two = recordPaths(resumeQueue(enqueuedTwo), new Map([["A", [...scaffold, "app:src/a.ts"]], ["B", [...scaffold, "app:src/b.ts"]]]));
  assert.deepEqual(nextStarts(two, { load: 0, cores: 14 }).map((entry) => entry.ticket.key), ["A", "B"], "both start at once");
  assert.deepEqual(two.entries.map((entry) => waitNote(entry, two.entries)), [null, null], "neither waits on the scaffolding");
  const enqueuedOne = enqueue(emptyQueue(1), [ticket("A"), ticket("B")], { choice, now: 1 });
  const one = recordPaths(resumeQueue(enqueuedOne), new Map([["A", [...scaffold, "app:src/a.ts"]], ["B", [...scaffold, "app:src/b.ts"]]]));
  assert.deepEqual(nextStarts(one, { load: 0, cores: 14 }).map((entry) => entry.ticket.key), ["A"], "the queue's limit still holds the second");
  const enqueuedShared = enqueue(emptyQueue(2), [ticket("A"), ticket("B")], { choice, now: 1 });
  const shared = recordPaths(resumeQueue(enqueuedShared), paths("app:eslint.config.ts"));
  assert.deepEqual(nextStarts(shared, { load: 0, cores: 14 }).map((entry) => entry.ticket.key), ["A"], "B shares eslint.config.ts with A, so it waits for A in this pass");
  const running = markRunning(markStarting(shared, "A", { now: 2 }), "A", { workspace: "w1", pane: "w1:p1" });
  assert.equal(waitNote(running.entries[1], running.entries), "Waits on A: both touch eslint.config.ts; still held: it is at work", "and the board names the shared file, not the directories");
});

test("A11-82: tickets of one batch whose plans share a path are held against each other: the earlier starts and the later waits", () => {
  const queued = resumeQueue(enqueue(emptyQueue(3), [ticket("A"), ticket("B")], { choice, now: 1 }));
  const batched = { ...queued, entries: queued.entries.map((entry) => ({ ...entry, batch: "b1" })) };
  const queue = recordPaths(batched, new Map([["A", ["app:src/a.ts"]], ["B", ["app:src/a.ts"]]]));
  assert.deepEqual(nextStarts(queue, { load: 0, cores: 14 }).map((entry) => entry.ticket.key), ["A"], "a shared batch is no reason to start both");
});

test("A11-82: a queued review round holds its pull requests' paths, so a run that shares one waits for the round, which starts", () => {
  const queue = recordPaths(feedbackRound(readyToMerge({ paths: ["app:src/a.ts"] }), "A", { feedback: "f", now: 9 }), new Map([["B", ["app:src/a.ts"]]]));
  assert.deepEqual(nextStarts(resumeQueue(queue), { load: 0, cores: 14 }).map((entry) => entry.ticket.key), ["A"], "B, queued first, waits for the round A is");
});

test("A11-82: a run whose plan is not read yet, or is planning, starts by its own rules: it is not held by a path, and a review round keeps its run's footprint", () => {
  const queue = feedbackRound(readyToMerge({ paths: ["app:src/a.ts"], plannedRepo: "app", pullFiles: { [pr.url]: ["src/b.ts"] } }), "A", { feedback: "f", now: 9 });
  assert.deepEqual([entryOfA(queue).paths, entryOfA(queue).plannedRepo, entryOfA(queue).pullFiles], [["app:src/a.ts"], "app", { [pr.url]: ["src/b.ts"] }], "the round carries the footprint");
  const retried = retry(endedWith({ kind: "needs-human", reason: "x" }, { review: [pr], paths: ["app:src/a.ts"] }), "A", { now: 9 });
  assert.deepEqual(entryOfA(retried).paths, ["app:src/a.ts"], "a retried review round keeps its paths");
  const plain = retry(endedWith({ kind: "needs-human", reason: "x" }, { paths: ["app:src/a.ts"] }), "A", { now: 9 });
  assert.equal(entryOfA(plain).paths, undefined, "a retried run reads its plan again");
  assert.equal(isPathsUnread(entryOfA(plain)), true);
  assert.equal(isPathsUnread({ ...entryOfA(plain), plan: { model: "opus", effort: "max" } }), false, "a planning run has no paths to read");
  assert.equal(isPathsUnread({ ...entryOfA(plain), review: [pr] }), false, "a review round keeps its run's paths");
});

test("A11-82: paths are recorded on queued runs only, and the files of a pull request on finished runs only", () => {
  const queued = recordPaths(enqueue(emptyQueue(2), [ticket("A"), ticket("B")], { choice, now: 1 }), new Map([["A", ["app:a.ts"]], ["B", []]]));
  assert.deepEqual(queued.entries.map((entry) => entry.paths), [["app:a.ts"], []], "an empty list is a plan read with no paths");
  assert.deepEqual(unreadPaths(queued), [], "both are read");
  const started = recordPaths(markStarting(queued, "A", { now: 2 }), new Map([["A", ["app:other.ts"]]]));
  assert.deepEqual(entryOfA(started).paths, ["app:a.ts"], "a started run keeps what it started with");
  const finished = recordPullFiles(endedWith({ kind: "draft-pr", prs: [pr] }), "A", { [pr.url]: ["src/c.ts"] });
  assert.deepEqual(entryOfA(finished).pullFiles, { [pr.url]: ["src/c.ts"] });
  assert.equal(recordPullFiles(queuedA(), "A", { [pr.url]: ["x"] }).entries[0].pullFiles, undefined, "a queued run has no pull request to read");
});
