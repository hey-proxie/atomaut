import assert from "node:assert/strict";
import { test } from "node:test";

import { present } from "../../../lib/present.ts";
import type { Blocker, Ticket } from "../../../plugins/contracts/tracker-records.types.ts";
import { waitsOn } from "../../board-view/pull-status-and-notes/status-and-holds.ts";
import { releasedNote, waitNote } from "../../board-view/pull-status-and-notes/waits-text.ts";
import { duePullWaits } from "../../pool/waiting/ended-pull-waits.ts";
import { expiredWaitsOf } from "../../pool/waiting/ended-ticket-waits.ts";
import { emptyQueue } from "../../queue-store/queue.ts";
import { nextStarts } from "../../queue-store/queue/starts.ts";
import { enqueue, type Queue } from "../queue-entries-and-outcomes.ts";
import { markRunning, markStarting, recordBlockers, recordPaths, resumeQueue } from "../queue-transitions.ts";
import { logOf } from "../run-log.ts";
import { doesResumeStoppedSession, pullWaitsDue, recordPullReads, recordRelations, recordStoppedStates, releaseWait, requeueBehindBlocker, unlistedKeysDue } from "./queue-blocker-wait.ts";
import { cycleDecided, cycleRoundStarted } from "./queue-cycle.ts";

const ticket = (key: string) => ({ key, title: key, description: "", url: "", branch: key.toLowerCase(), status: "Backlog", statusOrder: 0, team: "A11", project: null, priority: 0 }) as Ticket;
const FILES = ["lab:middleware/runtime/main.py"];
const WAIT = { keys: ["A11-229"], others: [{ kind: "fleetJob" as const, id: "fj-1" }] };

const waiterOf = (queue: Queue) => present(queue.entries.find((entry) => entry.ticket.key === "A11-231"), "the entry of A11-231 that waits");

test("A11-272: the parked run is queued again with its session, plan and paths, without its workspace or its blockers, and the log says why", () => {
  const requeued = requeueBehindBlocker(deadlocked(), "A11-231", { ...WAIT, session: "session-1", now: 50 });
  const entry = present(requeued.entries.find((entry) => entry.ticket.key === "A11-231"), "the requeued entry of A11-231");
  assert.deepEqual([entry.phase, entry.session, entry.workspace, entry.blockers, entry.paths], ["queued", "session-1", undefined, undefined, FILES]);
  assert.deepEqual(entry.stoppedForBlocker, { at: 50, ...WAIT });
  assert.ok(doesResumeStoppedSession(entry));
  assert.deepEqual(logOf(requeued, "A11-231").at(-1), { kind: "requeued", why: "blocker", at: 50 });
});

test("A11-272: a run that is not live is left alone", () => {
  const queue = deadlocked();
  assert.equal(requeueBehindBlocker(queue, "A11-229", { ...WAIT, now: 50 }), queue);
});

function assertDeadlockLetsGo(requeued: Queue, listed: readonly Blocker[]): void {
  const read = recordBlockers(requeued, new Map([["A11-231", listed]]));
  assert.deepEqual(nextStarts(read, { load: 0, cores: 14 }).map((entry) => entry.ticket.key), ["A11-229"]);
  const waiter = present(read.entries.find((entry) => entry.ticket.key === "A11-231"), "the entry of A11-231 read back");
  assert.deepEqual(waitsOn(waiter, read.entries).map(({ key }) => key), ["A11-229"]);
  assert.equal(waitNote(waiter, read.entries), "Waits for A11-229 to be done: its worker waits on it");
}

test("A11-272: the deadlock lets go: A11-229 starts on the files, and A11-231 waits for it whether or not the tracker lists the relation", () => {
  const requeued = requeueBehindBlocker(deadlocked(), "A11-231", { ...WAIT, session: "session-1", now: 50 });
  for (const listed of [[], [{ key: "A11-229", state: "unstarted", status: "Todo", pulls: {} }]]) assertDeadlockLetsGo(requeued, listed);
});

test("A11-272: a blocker it was stopped for is waited on until done, never stacked on, even with a branch pushed in its repository", () => {
  const requeued = requeueBehindBlocker(deadlocked(), "A11-231", { ...WAIT, now: 50 });
  const pushed = recordBlockers(requeued, new Map([["A11-231", [{ key: "A11-229", state: "started", status: "In Progress", branch: "a11-229", head: "abc", pulls: { "https://github.com/a11ign/lab/pull/3": "open" } }]]]));
  const withRepository = { ...pushed, entries: pushed.entries.map((entry) => ({ ...entry, projectRepo: "a11ign/lab" })) };
  const waiter = present(withRepository.entries.find((entry) => entry.ticket.key === "A11-231"), "the entry of A11-231 with its repository");
  assert.deepEqual(waitsOn(waiter, withRepository.entries).map(({ key }) => key), ["A11-229"]);
});

test("A11-272: a ticket the tracker does not list lets go once its state, as read, is completed; before the list is read nothing is asked", () => {
  const requeued = requeueBehindBlocker(deadlocked(), "A11-231", { keys: ["A11-500"], others: [], now: 50 });
  const waiter = () => present(read.entries.find((entry) => entry.ticket.key === "A11-231"), "the entry of A11-231 read back");
  const requeuedEntry = present(requeued.entries.find((entry) => entry.ticket.key === "A11-231"), "the requeued entry of A11-231");
  assert.deepEqual(unlistedKeysDue(requeuedEntry, 100), [], "its blockers are not read yet");
  let read = recordBlockers(requeued, new Map([["A11-231", []]]));
  assert.deepEqual(unlistedKeysDue(waiter(), 100), ["A11-500"]);
  read = recordStoppedStates(read, "A11-231", { states: new Map([["A11-500", "started"]]), now: 100 });
  assert.equal(waitsOn(waiter(), read.entries).length, 1);
  read = recordStoppedStates(read, "A11-231", { states: new Map([["A11-500", "completed"]]), now: 200 });
  assert.deepEqual(waitsOn(waiter(), read.entries), []);
});

test("A11-272: the board reads an unlisted ticket's state at most once a minute, and not once its wait has ended", () => {
  const read = recordBlockers(requeueBehindBlocker(deadlocked(), "A11-231", { keys: ["A11-500"], others: [], now: 50 }), new Map([["A11-231", []]]));
  const started = recordStoppedStates(read, "A11-231", { states: new Map([["A11-500", "started"]]), now: 1000 });
  assert.deepEqual([unlistedKeysDue(waiterOf(started), 1000 + 59_999), unlistedKeysDue(waiterOf(started), 1000 + 60_000)], [[], ["A11-500"]]);
  const canceled = recordStoppedStates(started, "A11-231", { states: new Map([["A11-500", "canceled"]]), now: 2000 });
  assert.deepEqual(unlistedKeysDue(waiterOf(canceled), 999_999), []);
});

test("A11-272: a ticket it was stopped for lets go only when the tracker reads it completed or canceled: merged pull requests that leave it open hold it, so the worker is not resumed into the same wait", () => {
  const requeued = requeueBehindBlocker(deadlocked(), "A11-231", { ...WAIT, now: 50 });
  const holds = (state: string) => {
    const read = recordBlockers(requeued, new Map([["A11-231", [{ key: "A11-229", state, status: state, pulls: { "https://github.com/a11ign/lab/pull/3": "merged" } }]]]));
    return waitsOn(present(read.entries.find((entry) => entry.ticket.key === "A11-231"), "the entry of A11-231 read back"), read.entries).length > 0;
  };
  assert.deepEqual(["started", "completed", "canceled"].map(holds), [true, false, false]);
});

test("A11-272: its start drops the record, so the run it resumes holds nothing behind the ticket", () => {
  const requeued = requeueBehindBlocker(deadlocked(), "A11-231", { ...WAIT, now: 50 });
  const started = markStarting(requeued, "A11-231", { now: 60 });
  assert.equal(present(started.entries.find((entry) => entry.ticket.key === "A11-231"), "the entry of A11-231 after its start").stoppedForBlocker, undefined);
});

const waiterIn = (queue: Queue) => present(queue.entries.find((entry) => entry.ticket.key === "A11-231"), "the entry of A11-231 that waits");
const LISTED = { key: "A11-229", state: "unstarted", status: "Todo", pulls: {} };

test("HEY-248: a released wait keeps its record with no keys, so the run still resumes its own session and holds nothing", () => {
  const requeued = requeueBehindBlocker(deadlocked(), "A11-231", { ...WAIT, session: "session-1", recorded: ["A11-229"], now: 50 });
  const read = recordBlockers(requeued, new Map([["A11-231", [LISTED]]]), 60);
  const released = releaseWait(read, { key: "A11-231", blockers: ["A11-229"], by: "unlink", now: 70 });
  const waiter = waiterIn(released);
  assert.deepEqual(waiter.stoppedForBlocker?.keys, []);
  assert.deepEqual(waiter.stoppedForBlocker?.released, [{ key: "A11-229", by: "unlink", at: 70 }]);
  assert.ok(doesResumeStoppedSession(waiter), "the record stays, so the worker's own session resumes and the plan is not written again");
  assert.equal(waiter.blockers, undefined, "its blockers are read afresh before it starts");
  assert.equal(waitNote(waiter, released.entries), null);
  assert.equal(waiter.brokenBlockers, undefined, "an unlink leaves nothing in the tracker to ignore");
});

test("HEY-248: a release asked for a ticket the run does not wait on, or for a run that is not stopped, changes nothing", () => {
  const requeued = requeueBehindBlocker(deadlocked(), "A11-231", { ...WAIT, now: 50 });
  assert.equal(releaseWait(requeued, { key: "A11-231", blockers: ["A11-777"], by: "unlink", now: 70 }), requeued);
  assert.equal(releaseWait(requeued, { key: "A11-999", blockers: ["A11-229"], by: "unlink", now: 70 }), requeued);
  const live = deadlocked();
  assert.equal(releaseWait(live, { key: "A11-231", blockers: ["A11-229"], by: "unlink", now: 70 }), live);
});

test("HEY-248: with two waited tickets, releasing one leaves the run held by the other", () => {
  const requeued = requeueBehindBlocker(deadlocked(), "A11-231", { keys: ["A11-229", "A11-300"], others: [], now: 50 });
  const released = releaseWait(requeued, { key: "a11-231", blockers: ["A11-229"], by: "unlink", now: 70 });
  assert.deepEqual(waiterIn(released).stoppedForBlocker?.keys, ["A11-300"]);
  const read = recordBlockers(released, new Map([["A11-231", []]]));
  assert.deepEqual(waitsOn(waiterIn(read), read.entries).map(({ key }) => key), ["A11-300"]);
});

test("HEY-248: a decision breaks the relation the board made, on the run's own record, though the tracker still lists it; a relation that was there before the wait keeps its rules", () => {
  const before = recordBlockers(deadlocked(), new Map([["A11-231", [{ ...LISTED, key: "A11-300" }]]]));
  const requeued = requeueBehindBlocker(before, "A11-231", { keys: ["A11-229", "A11-300"], others: [], recorded: ["A11-229"], now: 50 });
  const read = recordBlockers(requeued, new Map([["A11-231", [LISTED, { ...LISTED, key: "A11-300" }]]]));
  const released = releaseWait(read, { key: "A11-231", blockers: null, by: "decision", now: 90 });
  const again = recordBlockers(released, new Map([["A11-231", [LISTED, { ...LISTED, key: "A11-300" }]]]));
  assert.deepEqual(waiterIn(again).brokenBlockers, [{ key: "A11-229", reason: "a person's decision ended the wait", since: 90, by: "decision" }]);
  assert.deepEqual(waitsOn(waiterIn(again), again.entries).map(({ key }) => key), ["A11-300"], "the person's own relation holds as any blocker does");
  assert.equal(releasedNote(waiterIn(again)), "Not waiting on A11-229: a person's decision ended the wait");
  assert.doesNotMatch(waitNote(waiterIn(again), again.entries) ?? "", /its worker waits on it|A11-229/);
});

test("HEY-248: a relation the tracker listed and then no longer lists releases the run; one it never listed, and a failed read, do not", () => {
  const requeued = requeueBehindBlocker(deadlocked(), "A11-231", { keys: ["A11-229", "A11-300"], others: [], now: 50 });
  const listed = recordBlockers(requeued, new Map([["A11-231", [LISTED]]]), 60);
  assert.deepEqual(waiterIn(listed).stoppedForBlocker?.listed, ["A11-229"], "only the key a read listed is noted");
  const failed = recordBlockers(listed, new Map(), 70);
  assert.deepEqual(waiterIn(failed).stoppedForBlocker?.keys, ["A11-229", "A11-300"], "a read that failed has no answer for the run");
  const unlinked = recordBlockers(failed, new Map([["A11-231", []]]), 80);
  const stopped = waiterIn(unlinked).stoppedForBlocker;
  assert.deepEqual(stopped?.keys, ["A11-300"], "A11-300 was never listed, so the tracker may never have taken it");
  assert.deepEqual(stopped?.released, [{ key: "A11-229", by: "unlink", at: 80 }]);
});

test("HEY-248: a wait released while the planner's round for a wait cycle holds the run back is released on the run it brings back", () => {
  const requeued = requeueBehindBlocker(deadlocked(), "A11-231", { keys: ["A11-229"], others: [], recorded: ["A11-229"], now: 50 });
  const round = cycleRoundStarted(requeued, "A11-231", { id: "c1", sentence: "a cycle", edges: [{ from: "A11-231", to: "A11-229" }, { from: "A11-229", to: "A11-231" }], now: 60 });
  const released = releaseWait(round, { key: "A11-231", blockers: ["A11-229"], by: "unlink", now: 70 });
  assert.deepEqual(waiterIn(released).cycleRound?.before.stoppedForBlocker?.keys, []);
  const back = cycleDecided(released, "A11-231", { decision: { from: "A11-229", blocker: "A11-231", reason: "x" }, now: 80 });
  assert.deepEqual(waiterIn(back).stoppedForBlocker?.released, [{ key: "A11-229", by: "unlink", at: 70 }]);
});

test("HEY-248: a key a worker wrote in another case is matched to the tracker's: the board's own relation is told apart, and an unlink read releases it", () => {
  const requeued = requeueBehindBlocker(deadlocked(), "A11-231", { keys: ["a11-229"], others: [], recorded: ["a11-229"], now: 50 });
  const listed = recordBlockers(requeued, new Map([["A11-231", [LISTED]]]), 60);
  assert.deepEqual(waiterIn(listed).stoppedForBlocker?.listed, ["a11-229"]);
  const decided = releaseWait(listed, { key: "A11-231", blockers: null, by: "decision", now: 70 });
  const again = recordBlockers(decided, new Map([["A11-231", [LISTED]]]));
  assert.deepEqual(waitsOn(waiterIn(again), again.entries), [], "the tracker lists A11-229, and the run's record of the break names it as the worker wrote it");
  const unlinked = recordBlockers(listed, new Map([["A11-231", []]]), 80);
  assert.deepEqual(waiterIn(unlinked).stoppedForBlocker?.keys, []);
});

test("HEY-557: the card names the deadline, with its date when it is another day than the wait began on", () => {
  const at = Date.UTC(2026, 11, 28, 21);
  const noted = (until: number): string | null => {
    const requeued = requeueBehindBlocker(deadlocked(), "A11-231", { ...WAIT, until, now: at });
    return waitNote(waiterOf(requeued), requeued.entries);
  };
  assert.equal(noted(Date.UTC(2026, 11, 28, 22, 5)), "Waits for A11-229 to be done, or until 22:05Z: its worker waits on it");
  assert.equal(noted(Date.UTC(2026, 11, 29, 0, 5)), "Waits for A11-229 to be done, or until 2026-12-29 00:05Z: its worker waits on it");
});

test("HEY-557: a deadline breaks only the relation that could not be removed", () => {
  const requeued = requeueBehindBlocker(deadlocked(), "A11-231", { ...WAIT, keys: ["A11-229", "A11-230"], recorded: ["A11-229", "A11-230"], now: 50 });
  const released = waiterOf(releaseWait(requeued, { key: "A11-231", blockers: null, by: "deadline", unremoved: ["A11-230"], now: 90 }));
  assert.deepEqual(released.brokenBlockers, [{ key: "A11-230", reason: "the deadline its worker gave has passed", since: 90, by: "deadline" }]);
});

test("HEY-557: the made relations are recorded on the stop they were made for, and no later one", () => {
  const requeued = requeueBehindBlocker(deadlocked(), "A11-231", { ...WAIT, recorded: [], now: 50 });
  assert.deepEqual(waiterOf(recordRelations(requeued, "A11-231", { at: 50, recorded: ["A11-229"] })).stoppedForBlocker?.recorded, ["A11-229"]);
  assert.equal(recordRelations(requeued, "A11-231", { at: 49, recorded: ["A11-229"] }), requeued);
});

test("HEY-557: a run a cycle round holds back is recorded and released in the run the round replaced", () => {
  const requeued = requeueBehindBlocker(deadlocked(), "A11-231", { ...WAIT, until: 80, recorded: [], now: 50 });
  const round = cycleRoundStarted(requeued, "A11-231", { id: "c1", sentence: "a cycle", edges: [], now: 60 });
  const recorded = recordRelations(round, "A11-231", { at: 50, recorded: ["A11-229"] });
  assert.deepEqual(waiterOf(recorded).cycleRound?.before.stoppedForBlocker?.recorded, ["A11-229"]);
  assert.deepEqual(expiredWaitsOf(recorded.entries, 80), [{ key: "A11-231", keys: ["A11-229"], recorded: ["A11-229"] }]);
  assert.deepEqual(expiredWaitsOf(recorded.entries, 79), []);
  assert.deepEqual(waiterOf(releaseWait(recorded, { key: "A11-231", blockers: ["A11-229"], by: "deadline", now: 90 })).cycleRound?.before.stoppedForBlocker?.keys, []);
});

test("HEY-557: a ticket last read as done is not ended by the deadline, since it ended its own wait", () => {
  const requeued = requeueBehindBlocker(deadlocked(), "A11-231", { ...WAIT, keys: ["A11-229", "A11-230"], until: 80, now: 50 });
  const read = recordBlockers(requeued, new Map([["A11-231", [{ key: "A11-229", state: "completed", status: "Done", pulls: {} }]]]));
  assert.deepEqual(expiredWaitsOf(read.entries, 90).map(({ keys }) => keys), [["A11-230"]]);
  const both = recordStoppedStates(read, "A11-231", { states: new Map([["A11-230", "canceled"]]), now: 85 });
  assert.deepEqual(expiredWaitsOf(both.entries, 90), []);
});

test("HEY-557: a relation written after a decision had ended its wait is broken on the run", () => {
  const requeued = requeueBehindBlocker(deadlocked(), "A11-231", { ...WAIT, recorded: [], now: 50 });
  const decided = releaseWait(requeued, { key: "A11-231", blockers: null, by: "decision", now: 60 });
  const recorded = waiterOf(recordRelations(decided, "A11-231", { at: 50, recorded: ["A11-229"] }));
  assert.deepEqual(recorded.brokenBlockers, [{ key: "A11-229", reason: "a person's decision ended the wait", since: 60, by: "decision" }]);
});

const PULL_WAIT = { keys: ["A11-229", "A11-230"], others: [], pullWaits: { "A11-229": { until: "merged" as const }, "A11-230": { until: "opened" as const, mergedBefore: ["p/1"] } } };

const waitingOnPulls = () => requeueBehindBlocker(deadlocked(), "A11-231", { ...PULL_WAIT, now: 50 });

/** A11-231 running on the middleware files, with A11-229 queued behind them. */
function deadlocked(): Queue {
  const enqueued = enqueue(emptyQueue(3), [ticket("A11-231"), ticket("A11-229")], { choice: { model: "opus", effort: "high" }, now: 1 });
  const queued = recordPaths(resumeQueue(enqueued), new Map([["A11-231", FILES], ["A11-229", FILES]]));
  const blockersRead = recordBlockers(queued, new Map([["A11-231", []], ["A11-229", []]]));
  return markRunning(markStarting(blockersRead, "A11-231", { now: 2 }), "A11-231", { workspace: "w1", pane: "w1:p1" });
}

const dueOf = (queue: Queue, now = 100) => pullWaitsDue(waiterOf(queue), now).map(([key]) => key);

test("HEY-557: the pull request waits due are those on a ticket still waited on and not over, at most once a minute", () => {
  const queue = waitingOnPulls();
  assert.deepEqual(dueOf(queue), ["A11-229", "A11-230"]);
  assert.deepEqual(dueOf(releaseWait(queue, { key: "A11-231", blockers: ["A11-229"], by: "unlink", now: 60 })), ["A11-230"], "no longer waited on");
  const over = recordStoppedStates(queue, "A11-231", { states: new Map([["A11-229", "completed"]]), now: 60 });
  assert.deepEqual(dueOf(over), ["A11-230"], "its ticket is done");
  const read = recordPullReads(queue, "A11-231", { at: 50, mergedBefore: {}, now: 100 });
  assert.deepEqual([dueOf(read, 60_099), dueOf(read, 60_100)], [[], ["A11-229", "A11-230"]]);
  const notQueued = waiterOf(deadlocked());
  assert.deepEqual(pullWaitsDue(notQueued, 100), [], "a run that is not queued has none");
});

test("HEY-557: what had merged is recorded at a key's first read only, and only on the stop it was read for", () => {
  const queue = waitingOnPulls();
  const read = recordPullReads(queue, "A11-231", { at: 50, mergedBefore: { "A11-229": ["p/2"], "A11-230": ["p/3"] }, now: 100 });
  assert.deepEqual(waiterOf(read).stoppedForBlocker?.pullWaits, { "A11-229": { until: "merged", mergedBefore: ["p/2"] }, "A11-230": { until: "opened", mergedBefore: ["p/1"] } });
  assert.equal(recordPullReads(queue, "A11-231", { at: 49, mergedBefore: {}, now: 100 }), queue, "a later stop is not written to");
  const running = deadlocked();
  assert.equal(recordPullReads(running, "A11-231", { at: 50, mergedBefore: {}, now: 100 }), running);
});

test("HEY-557: a run a cycle round holds back is still read for its pull requests", () => {
  const queue = waitingOnPulls();
  const held = { ...queue, entries: queue.entries.map((entry) => (entry.ticket.key === "A11-231" ? { ...entry, stoppedForBlocker: undefined, cycleRound: { id: "c1", sentence: "", edges: [], before: entry } } : entry)) };
  assert.deepEqual(duePullWaits(held.entries, 100).map(({ key, waits }) => [key, waits.map(([waited]) => waited)]), [["A11-231", ["A11-229", "A11-230"]]]);
});
