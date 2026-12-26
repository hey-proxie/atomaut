// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- pure functions over a queue and its run log; nothing is run and no network is reached
/**
 * HEY-297: the minutes of each day with a free slot, queued work and no start, counted from the run log
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { emptyQueue } from "../queue-store/queue.ts";
import type { Entry, Queue } from "../queue/queue-entries-and-outcomes.ts";
import type { RunEvent } from "../queue/run-log.types.ts";
import { idleDays } from "./idle-time.ts";
import type { BoardOptions } from "./minutes.types.ts";
import { idleMinutes } from "./minutes-table.ts";

const MINUTE = 60_000;
const DAY = Date.parse("2026-12-21T00:00:00Z");
const at = (minutes: number): number => DAY + minutes * MINUTE;
const NOW = at(2 * 24 * 60 - 60);

const queuedAt = (minutes: number): RunEvent => ({ kind: "queued", model: "opus", effort: "high", planFirst: false, at: at(minutes) });
const startedAt = (minutes: number): RunEvent => ({ kind: "started", model: "opus", effort: "high", instance: null, at: at(minutes) });
const finishedAt = (minutes: number): RunEvent => ({ kind: "finished", outcome: "ready-pr", at: at(minutes) });

const boardOf = (runLog: Record<string, RunEvent[]>, { max = 2, phases = {} }: BoardOptions = {}): Queue =>
  ({ ...emptyQueue(max), runLog, entries: Object.entries(phases).map(([key, phase]) => ({ ticket: { key }, phase }) as Entry) });
const minutesOf = (runLog: Record<string, RunEvent[]>, options?: BoardOptions): (number | null)[] => idleDays(boardOf(runLog, options), 2, NOW).map(({ minutes }) => minutes);

test("HEY-297: a minute counts when a run waits and a slot is free, and not when the slots are full", () => {
  const runLog = {
    "A-1": [queuedAt(0), startedAt(10), finishedAt(100)],
    "A-2": [queuedAt(0), startedAt(30), finishedAt(100)],
    "A-3": [queuedAt(20), startedAt(100), finishedAt(110)],
  };
  assert.deepEqual(minutesOf(runLog), [30, 0], "0 to 30: A-1 and then A-2 wait beside a free slot; from 30 both slots are held while A-3 waits");
});

test("HEY-297: a stretch is split at midnight UTC, and a day before the log begins has none", () => {
  assert.deepEqual(minutesOf({ "A-1": [queuedAt(24 * 60 - 5), startedAt(24 * 60 + 7)] }), [5, 7]);
  assert.deepEqual(minutesOf({ "A-1": [queuedAt(24 * 60), startedAt(24 * 60 + 7)] }), [null, 7]);
});

test("HEY-297: a stretch the log never closes counts only while the board still has the run in that phase", () => {
  const log = { "A-1": [queuedAt(24 * 60)] };
  assert.deepEqual(minutesOf(log), [null, 0], "the run is gone");
  assert.deepEqual(minutesOf(log, { max: 2, phases: { "A-1": "finished" } }), [null, 0]);
  assert.deepEqual(minutesOf(log, { max: 2, phases: { "A-1": "queued" } }), [null, 23 * 60]);
  const running = { "A-1": [queuedAt(0), startedAt(0)], "A-2": [queuedAt(0), finishedAt(60)] };
  assert.deepEqual(minutesOf(running, { max: 1, phases: { "A-1": "running" } }), [0, 0], "a run still at work holds its slot up to now");
});

test("HEY-297: a queued run that leaves, a re-review, and a model change for a started run", () => {
  const removed: RunEvent = { kind: "removed", at: at(5) };
  const dropped: RunEvent = { kind: "round-dropped", cause: null, reason: null, at: at(5) };
  const dismissed: RunEvent = { kind: "dismissed", at: at(5) };
  for (const end of [removed, dropped, dismissed]) assert.deepEqual(minutesOf({ "A-1": [queuedAt(0), end] }), [5, 0], end.kind);
  const rereview: RunEvent = { kind: "round", cause: "rereview", reason: null, at: at(20) };
  assert.deepEqual(minutesOf({ "A-1": [queuedAt(0), startedAt(5), finishedAt(10), rereview] }, { max: 2, phases: { "A-1": "finished" } }), [5, 0]);
  const choice: RunEvent = { kind: "requeued", why: "choice", next: true, at: at(20) };
  assert.deepEqual(minutesOf({ "A-1": [queuedAt(0), startedAt(5), choice, finishedAt(30)] }), [5, 0]);
  const round: RunEvent = { kind: "round", cause: "feedback", reason: null, at: at(40) };
  assert.deepEqual(minutesOf({ "A-1": [queuedAt(0), startedAt(5), finishedAt(30), round, startedAt(48)] }), [13, 0]);
});

test("HEY-297: a talk session's round is no queued work, an answer through the board resumes a parked run, and a second start drops the stretch the log never closed", () => {
  const talk: RunEvent = { kind: "round", cause: "talk", reason: null, at: at(20) };
  const dismissed: RunEvent = { kind: "dismissed", at: at(90) };
  assert.deepEqual(minutesOf({ "A-1": [queuedAt(0), startedAt(5), finishedAt(10), talk, dismissed] }), [5, 0]);
  const answered: RunEvent = { kind: "answered", by: "answer", at: at(20) };
  const resumed = { "A-1": [startedAt(0), finishedAt(10), answered, finishedAt(60)], "A-2": [queuedAt(20), startedAt(60)] };
  assert.deepEqual(minutesOf(resumed, { max: 1 }), [0, 0], "the resumed run holds the one slot");
  const restarted = { "A-1": [startedAt(0), startedAt(30), finishedAt(60)], "A-2": [queuedAt(0), startedAt(60)] };
  assert.deepEqual(minutesOf(restarted, { max: 1 }), [30, 0], "the first start's stretch is dropped");
});

test("HEY-418: a run resumed in its terminal holds its slot, and a dropped talk session adds no idle time", () => {
  const resumed: RunEvent = { kind: "resumed", at: at(30) };
  const parked = [queuedAt(0), startedAt(0), finishedAt(10), resumed];
  const waiting = [queuedAt(20), startedAt(60)];
  assert.deepEqual(minutesOf({ "A-1": parked, "A-2": waiting }, { max: 1, phases: { "A-1": "running" } }), [10, 0], "from 30 the one slot is held while A-2 waits");
  const talk: RunEvent = { kind: "round", cause: "talk", reason: null, at: at(20) };
  const dropped: RunEvent = { kind: "talk-dropped", step: "removed", at: at(40) };
  assert.deepEqual(minutesOf({ "A-1": [queuedAt(0), startedAt(0), finishedAt(10), talk, dropped] }, { max: 2, phases: { "A-1": "finished" } }), [0, 0]);
});

test("HEY-418: a batch answered through the board for one ticket shares its slot again once all of it resumes", () => {
  const answered: RunEvent = { kind: "answered", by: "answer", at: at(20) };
  const resumed: RunEvent = { kind: "resumed", at: at(30) };
  const first = [queuedAt(0), startedAt(0), finishedAt(10), answered, resumed];
  const second = [queuedAt(0), startedAt(0), finishedAt(10), resumed];
  const waiting = [queuedAt(20), startedAt(60)];
  assert.deepEqual(minutesOf({ "A-1": first, "A-2": second, "A-3": waiting }, { max: 2, phases: { "A-1": "running", "A-2": "running" } }), [40, 0], "one slot of two is held, so A-3 waits beside a free one from 20 to 60");
});

test("HEY-297: the tickets of a batch start together and hold one slot", () => {
  const runLog = { "A-1": [startedAt(0), finishedAt(60)], "A-2": [startedAt(0), finishedAt(60)], "A-3": [queuedAt(0), startedAt(60)] };
  assert.deepEqual(minutesOf(runLog), [60, 0]);
});

test("HEY-297: the command prints a line for each day, and says which slot count it assumes", () => {
  const queue = boardOf({ "A-1": [queuedAt(24 * 60), startedAt(24 * 60 + 7)] }, { max: 3 });
  const { code, out } = idleMinutes(["--days=2"], { queue: () => queue, now: () => NOW });
  assert.equal(code, 0);
  assert.match(out, /assuming today's 3 slots/);
  assert.deepEqual(out.split("\n").slice(-2), ["2026-12-21  no log", "2026-12-22  7  (so far)"]);
  assert.equal(idleMinutes([], { queue: () => queue, now: () => NOW }).out.split("\n").length, 9, "7 days when none is said");
});

test("HEY-297: the command refuses a count of days that is none, and says why a queue cannot be read", () => {
  for (const flag of ["--days=0", "--days=x", "--days=1.5"]) assert.equal(idleMinutes([flag], { queue: () => boardOf({}), now: () => NOW }).code, 1, flag);
  const broken = idleMinutes([], { queue: () => { throw new Error("queue.json is not there"); }, now: () => NOW });
  assert.deepEqual(broken, { code: 1, out: "idle minutes: queue.json is not there" });
});
