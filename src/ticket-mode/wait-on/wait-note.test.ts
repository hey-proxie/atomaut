import assert from "node:assert/strict";
import { test } from "node:test";

import type { WorkingNote } from "../queue/queue-entries-and-outcomes.ts";
import type { Reading, Wait } from "./index.types.ts";
import { BACKGROUND_WAIT_MS, deadlineOf, declaredMark, MAX_WAKE_TRIES, repeatOf, undeclaredMark, wakeRefused } from "./wait-note.ts";
import { judgeWaits } from "./wait-verdict.ts";
import type { Judged } from "./wait-verdict.types.ts";

const MIN = 60_000;
const STALL = 30 * MIN;
const AT = Date.UTC(2026, 9, 25, 10, 0);
const JOB: Wait = { kind: "fleetJob", id: "fj-1" };
const RUN: Wait = { kind: "ciRun", repository: "a11ign/x", runId: 9 };

const note = (over: Partial<WorkingNote> = {}): WorkingNote => ({ reason: "r", at: AT, idleSince: AT, waits: [JOB], ...over });
const pending = (wait: Wait): Reading => ({ wait: wait as never, status: "pending", job: { state: "running", reason: null, results: null, progress: { done: 4, total: 6 }, estimatedFinish: null } }) as Reading;
const finished = (wait: Wait): Reading => ({ wait: wait as never, status: "finished", job: { state: "done", reason: null, results: "/r", progress: null, estimatedFinish: null } }) as Reading;
const failed = (): Reading => ({ wait: JOB as never, status: "failed", job: { state: "failed", reason: "box offline", results: null, progress: null, estimatedFinish: null } }) as Reading;
const judged = (readings: Reading[], readAt = AT): Judged => ({ verdict: judgeWaits(readings), readings, readAt, text: "Waiting on fleet job fj-1 (4 of 6 pages)" });

test("A11-245: the deadline is `until`, or three hours after the note", () => {
  assert.equal(deadlineOf({ at: AT }), AT + BACKGROUND_WAIT_MS);
  assert.equal(deadlineOf({ at: AT, until: AT + 5 * 60 * MIN }), AT + 300 * MIN);
});

test("A11-245: a declared wait inside its deadline is waiting with the card's line, whatever the idle time, and not woken", () => {
  const inside = declaredMark(note(), AT + 100 * MIN, { stallMs: STALL, judged: judged([pending(JOB)]) });
  assert.deepEqual([inside.waiting, inside.stalled, inside.woke, inside.waitText], [true, undefined, undefined, "Waiting on fleet job fj-1 (4 of 6 pages)"]);
  const unread = declaredMark(note(), AT, { stallMs: STALL, judged: null });
  assert.equal(unread.waitText, "Waiting on fleet job fj-1", "before any reading, the card names what it waits on");
});

test("A11-245: the wait ending wakes once: all finished, or any failed, with the items it told the worker had ended", () => {
  const done = declaredMark(note({ waits: [JOB, RUN] }), AT + MIN, { stallMs: STALL, judged: judged([finished(JOB), finished(RUN)]) });
  assert.deepEqual([done.woke, done.ended, done.idleSince], [{ at: AT + MIN, why: "finished" }, [JOB, RUN], AT + MIN]);
  const one = declaredMark(note({ waits: [JOB, RUN] }), AT + MIN, { stallMs: STALL, judged: judged([finished(JOB), pending(RUN)]) });
  assert.equal(one.woke, undefined, "one of two finished: no wake");
  const bad = declaredMark(note({ waits: [JOB, RUN] }), AT + MIN, { stallMs: STALL, judged: judged([failed(), pending(RUN)]) });
  assert.deepEqual([bad.woke?.why, bad.ended], ["failed", [JOB]], "any failed wakes at once");
  const again = declaredMark({ ...done }, AT + 2 * MIN, { stallMs: STALL, judged: judged([finished(JOB), finished(RUN)]) });
  assert.deepEqual(again.woke, done.woke, "a note already woken keeps its wake: it is not set again");
});

test("A11-245: past its deadline with items pending, a reading taken before the deadline wakes nothing and one at or after it wakes once, naming what is pending", () => {
  const until = AT + 10 * MIN;
  const late = (readAt: number) => declaredMark(note({ until, waits: [JOB, RUN] }), until + MIN, { stallMs: STALL, judged: judged([finished(JOB), pending(RUN)], readAt) });
  assert.equal(late(until - 1).woke, undefined, "a reading from before the deadline says nothing of it");
  assert.equal(late(until - 1).waiting, true, "and the run is still shown as waiting");
  assert.deepEqual(late(until).woke, { at: until + MIN, why: "late", on: "CI run a11ign/x#9" }, "only the pending item is named");
  const woken = late(until);
  const grace = declaredMark({ ...note({ until }), woke: woken.woke, idleSince: until + MIN }, until + MIN + STALL - 1, { stallMs: STALL, judged: null });
  assert.deepEqual([grace.stalled, grace.waiting], [undefined, undefined], "inside the grace after the prompt: neither stalled nor waiting");
  const stalled = declaredMark({ ...note({ until }), woke: woken.woke, idleSince: until + MIN }, until + MIN + STALL, { stallMs: STALL, judged: null });
  assert.equal(stalled.stallReason, `waited past ${new Date(until).toISOString()} on CI run a11ign/x#9`);
});

test("A11-245: a run woken for a finished wait that sits idle with no newer outcome is stalled after the idle grace, with no reason beyond idleness", () => {
  const woken = { ...note(), woke: { at: AT, why: "finished" as const }, ended: [JOB] };
  assert.equal(declaredMark(woken, AT + STALL - 1, { stallMs: STALL, judged: null }).stalled, undefined);
  const stalled = declaredMark(woken, AT + STALL, { stallMs: STALL, judged: null });
  assert.deepEqual([stalled.stalled, stalled.stallReason], [true, undefined]);
});

test("A11-245: a new note that declares only items the worker was just told had ended is a repeat, and is stalled for it, never woken", () => {
  const told = note({ woke: { at: AT, why: "finished" }, ended: [JOB, RUN] });
  assert.deepEqual(repeatOf(told, [JOB]), { repeat: true, ended: [JOB, RUN], woke: told.woke }, "it carries the wake, so a second identical rewrite is a repeat too");
  assert.deepEqual(repeatOf(told, [JOB, { kind: "fleetJob", id: "fj-2" }]), {}, "one new item: a new wait");
  assert.deepEqual(repeatOf(note({ woke: { at: AT, why: "late", on: "x" } }), [JOB]), {}, "a late prompt told it nothing had ended");
  assert.deepEqual(repeatOf(undefined, [JOB]), {}, "the first note is never a repeat");
  assert.deepEqual(repeatOf(told, undefined), {}, "an undeclared wait is never one");
  const marked = declaredMark(note({ repeat: true, ended: [JOB] }), AT + MIN, { stallMs: STALL, judged: judged([finished(JOB)]) });
  assert.deepEqual([marked.stalled, marked.stallReason, marked.woke], [true, "re-declared a wait that had already ended: fleet job fj-1", undefined]);
});

test("A11-245: a repeat is read once before it is judged: still over, it is stalled; not over (a CI run rerun under the same ID), it is an ordinary wait and wakes the worker when it ends", () => {
  const told = { at: AT, why: "failed" as const };
  const repeat = note({ repeat: true, ended: [JOB], woke: told });
  const unread = declaredMark(repeat, AT + MIN, { stallMs: STALL, judged: null });
  assert.deepEqual([unread.waiting, unread.stalled, unread.repeat], [true, undefined, true], "before any reading it is waiting, and still marked");
  const rerun = declaredMark(repeat, AT + MIN, { stallMs: STALL, judged: judged([pending(JOB)]) });
  assert.deepEqual([rerun.waiting, rerun.stalled, rerun.repeat, rerun.woke], [true, undefined, undefined, undefined], "pending: no longer a repeat, and not woken");
  const ended = declaredMark(rerun, AT + 2 * MIN, { stallMs: STALL, judged: judged([finished(JOB)]) });
  assert.deepEqual([ended.woke?.why, ended.stalled], ["finished", undefined], "and when it ends the worker is woken as for any wait");
  const still = declaredMark(repeat, AT + MIN, { stallMs: STALL, judged: judged([failed()]) });
  assert.deepEqual([still.stalled, still.repeat], [true, true], "still over: stalled, and still a repeat");
});

test("A11-245: a refused wake is not recorded as sent: the try is counted, and after three the run is stalled with the refusal", () => {
  const woke = { at: AT, why: "finished" as const };
  const sent = note({ woke, ended: [JOB] });
  const once = wakeRefused(sent, "the pane is busy", woke);
  assert.deepEqual([once.woke, once.wakeTries, once.wakeRefusal], [undefined, 1, "the pane is busy"]);
  assert.equal(wakeRefused(note({ woke: { at: AT + 1, why: "finished" } }), "x", woke).wakeTries, undefined, "a wake that is not the refused one is left alone");
  const spent = declaredMark({ ...once, wakeTries: MAX_WAKE_TRIES }, AT + MIN, { stallMs: STALL, judged: judged([finished(JOB)]) });
  assert.deepEqual([spent.stalled, spent.stallReason, spent.woke], [true, "could not wake the worker: the pane is busy", undefined]);
});

test("A11-236: an undeclared wait is waiting inside its deadline, woken once at it, and stalled only after the idle grace, naming what it waited on", () => {
  const plain = { reason: "r", at: AT, idleSince: AT, waitingOn: "the capture shells" };
  assert.equal(undeclaredMark(plain, AT + BACKGROUND_WAIT_MS - 1, STALL).waiting, true);
  const woken = undeclaredMark(plain, AT + BACKGROUND_WAIT_MS, STALL);
  assert.deepEqual([woken.woke, woken.waiting, woken.stalled], [{ at: AT + BACKGROUND_WAIT_MS, why: "late" }, undefined, undefined]);
  const stalled = undeclaredMark({ ...woken }, AT + BACKGROUND_WAIT_MS + STALL, STALL);
  assert.equal(stalled.stallReason, `waited past ${new Date(AT + BACKGROUND_WAIT_MS).toISOString()} on the capture shells`);
  assert.equal(undeclaredMark({ reason: "r", at: AT, idleSince: AT }, AT + BACKGROUND_WAIT_MS, STALL).woke?.why, "late", "live work with no job named is woken the same way");
});

test("A11-236: a late wake herdr keeps refusing is offered three times for an undeclared wait too, and then the run is stalled with the refusal", () => {
  const refused = { reason: "r", at: AT, idleSince: AT, waitingOn: "the capture shells", wakeTries: MAX_WAKE_TRIES, wakeRefusal: "no such agent" };
  const marked = undeclaredMark(refused, AT + BACKGROUND_WAIT_MS, STALL);
  assert.deepEqual([marked.stalled, marked.stallReason, marked.woke], [true, "could not wake the worker: no such agent", undefined]);
  assert.equal(undeclaredMark({ ...refused, wakeTries: MAX_WAKE_TRIES - 1 }, AT + BACKGROUND_WAIT_MS, STALL).woke?.why, "late", "two refusals: still offered");
});

test("A11-275: a run that declared an ask for the person's session is waiting, never stalled and never Needs you, until its deadline", () => {
  const SESSION: Wait = { kind: "session", ask: "run `atomaut update` on the Mac" };
  const asked = { wait: SESSION, status: "pending", result: null } as Reading;
  const text = "Waiting on the person's session: run `atomaut update` on the Mac (asked, no answer yet)";
  const waiting = declaredMark(note({ waits: [SESSION], until: AT + 120 * MIN }), AT + 100 * MIN, { stallMs: STALL, judged: { verdict: judgeWaits([asked]), readings: [], readAt: AT + 100 * MIN, text } });
  assert.deepEqual([waiting.waiting, waiting.stalled, waiting.woke, waiting.waitText], [true, undefined, undefined, text]);
  const unread = declaredMark(note({ waits: [SESSION] }), AT, { stallMs: STALL, judged: null });
  assert.equal(unread.waitText, "Waiting on the person's session: run `atomaut update` on the Mac", "before any reading, the card names the ask");
  const answered = declaredMark(note({ waits: [SESSION] }), AT + MIN, { stallMs: STALL, judged: { verdict: judgeWaits([{ wait: SESSION, status: "finished", result: "ok" } as Reading]), readings: [], readAt: AT + MIN, text } });
  assert.deepEqual([answered.woke, answered.ended], [{ at: AT + MIN, why: "finished" }, [SESSION]], "the answer wakes the worker once");
  const late = declaredMark(note({ waits: [SESSION], until: AT + 10 * MIN }), AT + 11 * MIN, { stallMs: STALL, judged: { verdict: judgeWaits([asked]), readings: [], readAt: AT + 11 * MIN, text } });
  assert.deepEqual(late.woke, { at: AT + 11 * MIN, why: "late", on: "the person's session: run `atomaut update` on the Mac" }, "an unanswered ask wakes the worker at its deadline to declare it again");
});

test("HEY-532: a refused prompt drops the boxes its own wake gave, and keeps those of an earlier one", () => {
  const boxesGiven = { boxes: ["a"], at: AT };
  const woke = { at: AT + 1, why: "finished" } as const;
  const note = { reason: "r", at: AT, boxesGiven, woke };
  assert.deepEqual(wakeRefused(note, "busy", woke).boxesGiven, boxesGiven);
  const own = { ...woke, at: AT };
  assert.equal(wakeRefused({ ...note, woke: own }, "busy", own).boxesGiven, undefined);
});

test("HEY-532: a wake gives boxes when the wait is over, and none when the deadline passes with another item pending", () => {
  const free: Reading = { wait: { kind: "fleetFree", boxes: 1 }, status: "finished", rows: [], kept: [], given: ["a"] };
  const pending = { wait: JOB, status: "unreadable", why: "no answer" } as Reading;
  const note = { reason: "r", at: AT, until: AT + 1, waits: [free.wait, JOB] };
  const late = declaredMark(note, AT + 1, { stallMs: 1, judged: judged([free, pending], AT + 1) });
  assert.equal(late.woke?.why, "late");
  assert.equal(late.boxesGiven, undefined);
  const over = declaredMark(note, AT, { stallMs: 1, judged: judged([free]) });
  assert.deepEqual(over.boxesGiven, { boxes: ["a"], at: AT });
});
