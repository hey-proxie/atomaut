import assert from "node:assert/strict";
import { test } from "node:test";

import { present } from "../../lib/present.ts";
import type { BoardSignal } from "../board-signals/store.types.ts";
import type { RunEvent } from "../queue/run-log.types.ts";
import { isExplainedBy, pullLastEvent, pullStall, runLastEvent, runStall } from "./detect.ts";
import type { PullEvents, StallOverrides, StallReads } from "./detect.types.ts";
import { hostTime, HOUR, MINUTE, NOW, queuedEvent, queueOf, queueWith, roundEvent, run } from "./stall-cases.test.support.ts";

const TIMEOUTS = { run: 3, pull: 3 };
const NO_PULLS: PullEvents = new Map();
const LIMIT = { now: NOW, hours: 3 };

/**
 * What the reads of `queue` come to at {@link NOW}.
 * @param queue the runs and their logs
 * @param over the last events of the pull requests, and the limits, where they are not none and 3 hours
 */
const readsOf = (queue: ReturnType<typeof queueOf>, over: Partial<Pick<StallReads, "pulls" | "timeouts">> = {}): StallReads => ({ queue, pulls: NO_PULLS, now: NOW, timeouts: TIMEOUTS, ...over });

/**
 * The signal a reading of the run `key` of `queue` comes to at {@link NOW}, or "unknown" when it is.
 * @param queue the runs and their logs
 * @param key the run's ticket
 * @param over the last events of the pull requests, and the limits, where they are not none and 3 hours
 * @param over.pulls the last event of each pull request
 * @param over.timeouts the hours of each kind
 */
const signalOf = (queue: ReturnType<typeof queueOf>, key: string, over: StallOverrides = {}): BoardSignal | null | "unknown" => {
  const reading = runStall(present(queue.entries.find(({ ticket }) => ticket.key === key), "the queue entry of the given ticket"), readsOf(queue, over));
  return reading === "unknown" ? reading : reading.signal;
};

test("A11-552: a queued run whose last event is 4 h old is listed, with its last event, its age, and the tool to act with", () => {
  const queue = queueOf([run("A11-1", "queued", { queuedAt: NOW - 4 * HOUR })], { "A11-1": [queuedEvent(4 * HOUR)] });
  assert.deepEqual(signalOf(queue, "A11-1"), {
    kind: "stalled", key: "A11-1", target: "A11-1", since: NOW - 4 * HOUR,
    reason: "A11-1 has had no new event for 4 h 0 min (stall timeout 3 h): last queued at 08:00Z",
    act: "board_status(detail: true) names what holds it, and the board starts it once it is free; or remove(key: \"A11-1\", confirm: true) takes it off the queue",
  });
});

test("A11-552: a run whose last event is 2 h old is not listed, and one exactly at the timeout is not either", () => {
  const queue = queueOf([run("A11-2", "queued", { queuedAt: NOW - 2 * HOUR }), run("A11-3", "queued", { queuedAt: NOW - 3 * HOUR })], { "A11-2": [queuedEvent(2 * HOUR)] });
  assert.equal(signalOf(queue, "A11-2"), null);
  assert.equal(signalOf(queue, "A11-3"), null, "longer than the timeout, not as long");
  const later = queueOf([run("A11-3", "queued", { queuedAt: NOW - 3 * HOUR - MINUTE })]);
  assert.notEqual(signalOf(later, "A11-3"), null);
});

test("A11-552: the stall is counted from the newest event, whatever the log says: a started run, a working note and a resume prompt each move it", () => {
  const stale = { queuedAt: NOW - 9 * HOUR };
  const running = queueOf([run("A11-4", "running", { ...stale, idleSince: NOW - 9 * HOUR })], { "A11-4": [roundEvent(8 * HOUR)] });
  assert.notEqual(signalOf(running, "A11-4"), null);
  for (const [what, fields] of [["startedAt", { startedAt: NOW - HOUR }], ["working.at", { working: { reason: "x", at: NOW - HOUR } }], ["resume.at", { resume: { at: NOW - HOUR, after: "idle" } }]] as const) {
    const resumed = queueOf([run("A11-4", "running", { ...stale, idleSince: NOW - 9 * HOUR, ...fields })], { "A11-4": [roundEvent(8 * HOUR)] });
    assert.equal(signalOf(resumed, "A11-4"), null, what);
  }
  const newest = queueOf([run("A11-4", "running", { ...stale, idleSince: NOW - 9 * HOUR })], { "A11-4": [roundEvent(8 * HOUR), roundEvent(HOUR)] });
  assert.equal(signalOf(newest, "A11-4"), null, "the log's last event is its newest");
});

test("A11-552: a running run with no idleSince is busy, and is not listed whatever its log; with idleSince 4 h ago it is listed from then", () => {
  const log = { "A11-5": [roundEvent(5 * HOUR)] };
  const busy = queueOf([run("A11-5", "running", { startedAt: NOW - 6 * HOUR })], log);
  assert.equal(signalOf(busy, "A11-5"), null);
  assert.equal(runLastEvent(busy.entries[0], readsOf(busy))?.what, "pane active");
  const idle = queueOf([run("A11-5", "running", { startedAt: NOW - 6 * HOUR, idleSince: NOW - 4 * HOUR, workspace: "w1" })], log);
  assert.deepEqual(signalOf(idle, "A11-5"), {
    kind: "stalled", key: "A11-5", target: "A11-5", since: NOW - 4 * HOUR, reason: "A11-5 has had no new event for 4 h 0 min (stall timeout 3 h): last pane active at 08:00Z",
    act: "pane(key: \"A11-5\") shows where it sits; with no dialog there, pane_input(key: \"A11-5\", text: \"continue\", confirm: true) sends it on, or stop(key: \"A11-5\", confirm: true) ends it",
  });
});

test("HEY-519: the act of a queued run with an open pull request names no remove, and of a starting run or a running run with no terminal only stop", () => {
  const url = "https://github.com/a11ign/agent-org/pull/12";
  const actOf = (phase: Parameters<typeof run>[1], fields: Parameters<typeof run>[2]) => {
    const queue = queueOf([run("A11-1", phase, { queuedAt: NOW - 4 * HOUR, ...fields })]);
    return (signalOf(queue, "A11-1", { pulls: new Map([[url, { at: NOW - 4 * HOUR, what: "pull request updated" }]]) }) as BoardSignal).act;
  };
  const open = { outcome: { kind: "ready-pr" as const, prs: [{ repo: "a11ign/agent-org", url }] } };
  assert.equal(actOf("queued", open), "board_status(detail: true) names what holds it, and the board starts it once it is free; it stays on the queue while its pull request is open");
  const stopOnly = "no terminal is open on it: stop(key: \"A11-1\", confirm: true) ends it";
  assert.equal(actOf("starting", { workspace: "w1" }), stopOnly);
  assert.equal(actOf("running", { idleSince: NOW - 4 * HOUR }), stopOnly);
  assert.equal(actOf("running", { workspace: "w1", waiting: true }), "pane(key: \"A11-1\") shows the dialog it sits at, which pane_input answers by choice or keys; or stop(key: \"A11-1\", confirm: true) ends it");
});

test("A11-552: a run with a declared wait whose until is 1 h ahead is not listed however old its last event; once until has passed it is", () => {
  const waiting = (until: number) => queueOf([run("A11-6", "running", { idleSince: NOW - 6 * HOUR, working: { reason: "ci", at: NOW - 6 * HOUR, until } })], { "A11-6": [roundEvent(6 * HOUR)] });
  assert.equal(signalOf(waiting(NOW + HOUR), "A11-6"), null);
  assert.notEqual(signalOf(waiting(NOW - MINUTE), "A11-6"), null);
});

const BLOCKER = { key: "A11-B", state: "In Progress", status: "running" };

test("A11-552: a queued run waiting on a blocker on the board that moved 10 min ago is not listed", () => {
  const queue = queueOf([run("A11-W", "queued", { queuedAt: NOW - 5 * HOUR, blockers: [BLOCKER] }), run("A11-B", "running", { startedAt: NOW - 6 * HOUR })], { "A11-B": [roundEvent(10 * MINUTE)], "A11-W": [queuedEvent(5 * HOUR)] });
  assert.equal(signalOf(queue, "A11-W"), null);
});

test("HEY-113: a queued run behind a blocker that is idle past the timeout, or is not on the board, is not listed; the idle blocker still is", () => {
  const stalledBlocker = queueOf([run("A11-W", "queued", { queuedAt: NOW - 5 * HOUR, blockers: [BLOCKER] }), run("A11-B", "running", { startedAt: NOW - 6 * HOUR, idleSince: NOW - 5 * HOUR })]);
  assert.equal(signalOf(stalledBlocker, "A11-W"), null, "its stall is the blocker's, reported once");
  assert.notEqual(signalOf(stalledBlocker, "A11-B"), null);
  const absent = queueOf([run("A11-W", "queued", { queuedAt: NOW - 5 * HOUR, blockers: [BLOCKER] })]);
  assert.equal(signalOf(absent, "A11-W"), null);
});

test("HEY-113: a queued run blocked by an open ticket that is not on the board, idle 10 h, is not listed", () => {
  const blockers = [{ key: "A11-613", state: "Todo", status: "queued" }, { key: "A11-614", state: "Todo", status: "queued" }];
  const queue = queueOf([run("A11-612", "queued", { queuedAt: NOW - 10 * HOUR - 29 * MINUTE, blockers })], { "A11-612": [{ ...queuedEvent(10 * HOUR + 29 * MINUTE) }] });
  assert.equal(signalOf(queue, "A11-612"), null);
});

test("A11-552: a queued run held by the overlap with a run that moved 10 min ago is not listed", () => {
  const files = { paths: ["src/a.ts"], repos: ["a11ign/agent-org"] };
  const queue = queueOf([run("A11-W", "queued", { queuedAt: NOW - 5 * HOUR, ...files }), run("A11-H", "running", { startedAt: NOW - 6 * HOUR, ...files })], { "A11-H": [roundEvent(10 * MINUTE)] });
  assert.equal(signalOf(queue, "A11-W"), null);
});

test("HEY-113: a queued run held by the reservation of an older queued run is not listed, whether that run moves, waits behind a run that moves, or nothing moves; the idle reserving run is", () => {
  const files = { paths: ["src/a.ts"], repos: ["a11ign/agent-org"], plannedRepo: "a11ign/agent-org" };
  const waiting = run("A11-W", "queued", { queuedAt: NOW - 5 * HOUR, ...files });
  const reserving = run("A11-H", "queued", { queuedAt: NOW - 6 * HOUR, reservedSince: NOW - 4 * HOUR, ...files });
  const moved = queueOf([waiting, reserving], { "A11-H": [roundEvent(10 * MINUTE)] });
  assert.equal(signalOf(moved, "A11-W"), null, "the reserving run moved");
  const live = run("A11-L", "running", { startedAt: NOW - 6 * HOUR, ...files });
  const behindLive = queueOf([waiting, reserving, live], { "A11-H": [queuedEvent(6 * HOUR)], "A11-L": [roundEvent(10 * MINUTE)] });
  assert.equal(signalOf(behindLive, "A11-W"), null, "the reserving run waits behind a run that moves");
  const idle = queueOf([waiting, reserving], { "A11-H": [queuedEvent(6 * HOUR)] });
  assert.equal(signalOf(idle, "A11-W"), null, "nothing moves: the stall is the reserving run's");
  assert.notEqual(signalOf(idle, "A11-H"), null, "the reserving run is unblocked and idle");
});

test("HEY-113: a queued run held by the overlap with a run that is idle past the timeout is not listed; the idle holder is", () => {
  const files = { paths: ["src/a.ts"], repos: ["a11ign/agent-org"] };
  const queue = queueOf([run("A11-W", "queued", { queuedAt: NOW - 5 * HOUR, ...files }), run("A11-H", "running", { startedAt: NOW - 6 * HOUR, idleSince: NOW - 5 * HOUR, ...files })]);
  assert.equal(signalOf(queue, "A11-W"), null);
  assert.notEqual(signalOf(queue, "A11-H"), null);
});

test("HEY-113: a queued run whose blocker was canceled or completed is not waiting, and idle 5 h is still listed; so is one whose plan or blockers could not be read, or that a session holds", () => {
  const idle = { queuedAt: NOW - 5 * HOUR };
  const listed = (over: Record<string, unknown>) => signalOf(queueOf([run("A11-W", "queued", { ...idle, ...over })]), "A11-W");
  assert.notEqual(listed({ blockers: [{ key: "A11-B", state: "canceled", status: "cancelled" }] }), null, "a canceled blocker never finishes");
  assert.notEqual(listed({ blockers: [{ key: "A11-B", state: "completed", status: "completed" }] }), null, "a completed blocker is done");
  assert.notEqual(listed({ pathsFailure: "HTTP 502" }), null, "a plan that could not be read is a fault, not a wait");
  assert.notEqual(listed({ pathsFailure: "HTTP 502", paths: ["src/a.ts"], repos: ["a11ign/agent-org"], blockers: [BLOCKER] }), null, "a fault is not hidden behind a wait");
  assert.notEqual(listed({ blockersFailure: { error: "HTTP 502", retryAt: NOW + HOUR } }), null, "blockers that could not be read are a fault");
  assert.notEqual(listed({ sessionWait: "run it on the person's machine" }), null, "a session hold has its own item");
});

test("A11-552: a run's open pull request that updated 1 h ago keeps the run from being listed; one that cannot be read leaves the run unknown", () => {
  const url = "https://github.com/a11ign/agent-org/pull/12";
  const queue = queueOf([run("A11-7", "queued", { queuedAt: NOW - 6 * HOUR, outcome: { kind: "ready-pr", prs: [{ repo: "a11ign/agent-org", url }] } })]);
  assert.equal(signalOf(queue, "A11-7", { pulls: new Map([[url, { at: NOW - HOUR, what: "pull request updated" }]]) }), null);
  assert.equal(signalOf(queue, "A11-7", { pulls: new Map([[url, null]]) }), "unknown");
  assert.notEqual(signalOf(queue, "A11-7", { pulls: new Map([[url, { at: NOW - 5 * HOUR, what: "pull request updated" }]]) }), null);
});

test("A11-552: a queued run the board holds on purpose, paused or with every slot taken, is not listed; with a free slot and no pause it is", () => {
  const waiting = run("A11-Q", "queued", { queuedAt: NOW - 5 * HOUR });
  const busy = [run("A11-R1", "running"), run("A11-R2", "running")];
  const free = queueOf([waiting, ...busy]);
  assert.notEqual(signalOf(free, "A11-Q"), null, "one slot of 3 is free");
  assert.equal(signalOf(queueWith(free, { max: 2 }), "A11-Q"), null, "both slots are taken");
  const paused = queueWith(queueOf([waiting]), { paused: true });
  assert.equal(signalOf(paused, "A11-Q"), null, "the board is paused");
  const finishedHolds = queueWith(queueOf([waiting, run("A11-F", "finished")]), { max: 1 });
  assert.notEqual(signalOf(finishedHolds, "A11-Q"), null, "a finished run holds no slot");
});

test("A11-552: a run that is finished is no target, and the timeout of each kind is its own", () => {
  const finishedOnly = queueOf([run("A11-8", "finished", { queuedAt: NOW - 9 * HOUR })]);
  assert.equal(signalOf(finishedOnly, "A11-8"), null);
  const queue = queueOf([run("A11-9", "queued", { queuedAt: NOW - 4 * HOUR })]);
  assert.equal(signalOf(queue, "A11-9", { timeouts: { run: 5, pull: 1 } }), null, "the pull timeout does not move a run");
  assert.notEqual(signalOf(queue, "A11-9", { timeouts: { run: 1.5, pull: 9 } }), null);
  assert.match((signalOf(queue, "A11-9", { timeouts: { run: 1.5, pull: 9 } }) as unknown as BoardSignal).reason, /\(stall timeout 1\.5 h\)/);
});

/** The last event of a run that holds `event` in its log, named as the board names it. */
const words = (event: RunEvent): string | undefined => {
  const queue = queueOf([run("A11-10", "queued")], { "A11-10": [event] });
  return runLastEvent(queue.entries[0], readsOf(queue))?.what;
};

test("A11-552: the last event of a run is named by its log event's kind and its cause or pull request", () => {
  const url = "https://github.com/a11ign/agent-org/pull/12";
  assert.equal(words(roundEvent(HOUR)), "round (feedback)");
  assert.equal(words({ kind: "pr-opened", url, at: NOW - HOUR }), "pr-opened a11ign/agent-org #12");
  assert.equal(words({ kind: "requeued", why: "retry", at: NOW - HOUR }), "requeued (retry)");
  assert.equal(words({ kind: "finished", outcome: "ready-pr", at: NOW - HOUR }), "finished (ready-pr)");
  assert.equal(words({ kind: "dismissed", at: NOW - HOUR }), "dismissed");
});

const URL5 = "https://github.com/a11ign/a11ign/pull/5755";

test("A11-552: a pull request's last event is the newest of its updatedAt and each check's start and end", () => {
  assert.deepEqual(pullLastEvent({ updatedAt: hostTime(5 * HOUR) }), { at: NOW - 5 * HOUR, what: "pull request updated" });
  const checkEvents = [{ name: "gate", event: "started", at: NOW - 2 * HOUR }, { name: "gate", event: "completed", at: NOW - HOUR }, { name: "suite", event: "started", at: NOW - 4 * HOUR }];
  assert.deepEqual(pullLastEvent({ updatedAt: hostTime(5 * HOUR), checkEvents }), { at: NOW - HOUR, what: "check gate completed" });
  assert.equal(pullLastEvent({ checkEvents }), null, "no updatedAt says nothing of it");
  assert.equal(pullLastEvent({ updatedAt: "yesterday" }), null);
});

test("A11-552: a pull request no ticket holds, 5 h without an event, is listed with no board action; one held by a ticket names it and respond", () => {
  const last = { at: NOW - 5 * HOUR, what: "pull request updated" };
  const free = pullStall({ url: URL5, holder: null, last }, LIMIT);
  assert.deepEqual(free, { kind: "stalled", key: null, target: URL5, since: NOW - 5 * HOUR,
    reason: "a11ign/a11ign #5755 has had no new event for 5 h 0 min (stall timeout 3 h): last pull request updated at 07:00Z",
    act: `no board action: comment on it, close it with close_pr(pull: "${URL5}"), or file a ticket for it with file_ticket` });
  const finished = run("A11-9", "finished");
  assert.equal(pullStall({ url: URL5, holder: finished, last }, LIMIT)?.act, "respond(key: \"A11-9\") to start a round on it");
  assert.equal(pullStall({ url: URL5, holder: run("A11-9", "finished", { outcome: { kind: "stopped" } }), last }, LIMIT)?.act, "no board action: A11-9 was stopped: there is nothing for a worker to answer");
  assert.equal(pullStall({ url: URL5, holder: null, last: { at: NOW - 2 * HOUR, what: "x" } }, LIMIT), null);
});

/** A ticketless pull or other item that names `over` in its fields. */
const other = (over: Record<string, unknown>) => ({ kind: "ticketless-pull", key: null, reason: "x", ...over });

test("A11-552: another item explains a stall of its target: a pull request by its target or its label, a run by its key, and a stall never explains a stall", () => {
  assert.equal(isExplainedBy(URL5, [other({ target: URL5 })]), true);
  assert.equal(isExplainedBy(URL5, [other({ kind: "approval-not-covering-head", reason: "a11ign/a11ign #5755 approved at abc" })]), true);
  assert.equal(isExplainedBy(URL5, [other({ reason: "a11ign/a11ign #57551 is red" })]), false, "#57551 is another pull request");
  assert.equal(isExplainedBy(URL5, [other({ reason: "other/repo #5755 is red" })]), false);
  assert.equal(isExplainedBy("A11-1", [other({ kind: "needs-you", key: "A11-1" })]), true);
  assert.equal(isExplainedBy("A11-1", [other({ kind: "needs-you", key: "A11-2" })]), false);
  assert.equal(isExplainedBy("A11-1", [other({ kind: "stalled", key: "A11-1" })]), false);
  assert.equal(isExplainedBy(URL5, []), false);
});

const PASS_PULL = "https://github.com/a11ign/a/pull/8";
const betweenPasses = (partial: string) => queueOf([run("A11-7", "finished", {
  partial, outcome: { kind: "ready-pr", prs: [{ repo: "a11ign/a", url: PASS_PULL }] }, pullStates: { [PASS_PULL]: "merged" },
})], { "A11-7": [roundEvent(4 * HOUR)] });

test("HEY-140: a finished run between passes of a repeating step with no event for 4 h is listed, since no card asks for it and no pull request of it is open", () => {
  assert.deepEqual(signalOf(betweenPasses("pass 2 of step 3 (repeats)"), "A11-7"), {
    kind: "stalled", key: "A11-7", target: "A11-7", since: NOW - 4 * HOUR, reason: "A11-7 has had no new event for 4 h 0 min (stall timeout 3 h): last round (feedback) at 08:00Z",
    act: "no worker is on its next pass: queue(keys: [\"A11-7\"]) starts what remains, or dismiss(key: \"A11-7\", confirm: true) takes it off the board",
  });
  assert.equal(signalOf(betweenPasses("step 2 of 3"), "A11-7"), null, "any other finished run is left to its card");
});

test("HEY-188: a queued run held by its repository's hold, past the stall timeout, is owned by the repo-held item and gives no stalled signal", () => {
  const base = queueOf([run("A11-H", "queued", { queuedAt: NOW - 5 * HOUR, plannedRepo: "atomaut" })], { "A11-H": [queuedEvent(5 * HOUR)] });
  assert.notEqual(signalOf(base, "A11-H"), null, "without the hold the run is stalled");
  const held = { ...base, repoHolds: { atomaut: { kind: "push" as const, reason: "remote: denied", since: NOW - 5 * HOUR } } };
  assert.equal(signalOf(held, "A11-H"), null);
});

test("HEY-398: a waiting run whose idle clock the watch cleared last did something when it went idle, not now", () => {
  const queue = queueOf([run("A11-8", "running", { startedAt: NOW - 6 * HOUR, working: { reason: "shell", at: NOW - 5 * HOUR, idleSince: NOW - 4 * HOUR, waiting: true } })]);
  assert.deepEqual(runLastEvent(queue.entries[0], readsOf(queue)), { at: NOW - 4 * HOUR, what: "pane active" });
});

test("HEY-398: a run at a dialog last did something when it stopped there", () => {
  const queue = queueOf([run("A11-8", "running", { startedAt: NOW - 6 * HOUR, waiting: true })], { "A11-8": [{ kind: "needs-you", reason: "a menu", at: NOW - 2 * HOUR }] });
  assert.equal(runLastEvent(queue.entries[0], readsOf(queue))?.at, NOW - 2 * HOUR);
});

test("HEY-398: a waiting run with no until, inside the board's deadline for it, is not a stall", () => {
  const working = { reason: "shell", at: NOW - HOUR, idleSince: NOW - 4 * HOUR, waiting: true };
  const waiting = (over: object) => queueOf([run("A11-8", "running", { startedAt: NOW - 6 * HOUR, working: { ...working, ...over } })]);
  const timeouts = { run: 0.5, pull: 3 };
  assert.equal(signalOf(waiting({}), "A11-8", { timeouts }), null);
  assert.notEqual(signalOf(waiting({ at: NOW - 5 * HOUR }), "A11-8", { timeouts }), null, "past the deadline it is one");
});

/** The last event of a running run with the `fields` given, whose transcripts last grew at `written`. */
const lastWithTranscript = (fields: Parameters<typeof run>[2], written: number) => runLastEvent(run("A11-9", "running", fields), { ...readsOf(queueOf([])), transcriptAt: () => written });

test("HEY-427: a running run's pane stamp is its transcript time, never ahead of now, and an idle run keeps the time it went idle", () => {
  assert.deepEqual(lastWithTranscript({}, NOW - HOUR), { at: NOW - HOUR, what: "transcript entry" });
  assert.deepEqual(lastWithTranscript({}, NOW + HOUR), { at: NOW, what: "transcript entry" });
  assert.deepEqual(lastWithTranscript({ idleSince: NOW - 2 * HOUR }, NOW - HOUR), { at: NOW - 2 * HOUR, what: "pane active" });
});

test("HEY-447: a queued run behind a run that only waits is listed, since the waiting run holds no slot", () => {
  const waiting = run("A11-Q", "queued", { queuedAt: NOW - 5 * HOUR });
  const full = (fields: Record<string, unknown>) => queueWith(queueOf([waiting, run("A11-R1", "running", fields)]), { max: 1 });
  assert.equal(signalOf(full({}), "A11-Q"), null, "the one slot is taken");
  assert.notEqual(signalOf(full({ working: { reason: "waits", at: NOW, slotFreedAt: NOW } }), "A11-Q"), null);
});

test("HEY-450: a queued run held for a round that does not fit is waiting its turn, however long, and is not listed", () => {
  const waiting = run("A11-Q", "queued", { queuedAt: NOW - 5 * HOUR });
  const round = run("A11-ROUND", "queued", { queuedAt: NOW - 5 * HOUR, review: [{ repo: "atomaut", url: "https://github.com/hey-proxie/atomaut/pull/1" }], fitWait: { wait: "waits for memory", brief: "needs 5.9 GB" } });
  assert.notEqual(signalOf(queueOf([waiting]), "A11-Q"), null);
  assert.equal(signalOf(queueOf([waiting, round]), "A11-Q"), null);
});
