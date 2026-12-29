import assert from "node:assert/strict";
import { test } from "node:test";

import { present } from "../../lib/present.ts";
import type { CheckHead } from "../board-view/view-types-and-filters.ts";
import type { CheckStep } from "../pr-state-machine/red-check-transitions.types.ts";
import { carryOverrun, isOverlong, isQuiet, longestOf, overrunAt, overrunFound, roundOn, stopStep, withoutAnotherRerun, withoutHold } from "./overrun-step.ts";
import { logEnd, reranNote, stoppedNote } from "./overrun-words.ts";

const MINUTE = 60_000;
const HEAD = "8e702f39".padEnd(40, "0");
const UI = { name: "ui", ranMs: 14 * MINUTE, longestMs: 4 * MINUTE, detailsUrl: "https://github.com/o/r/actions/runs/1/job/2" };
const found = (known?: CheckHead) => overrunFound(known, { head: HEAD, overdue: [UI], now: 0 });

test("HEY-548: too long is over 10 minutes and over one and a half times the longest run, both", () => {
  assert.deepEqual([[10, 1], [11, 1], [15, 10], [16, 10]].map(([ran, longest]) => isOverlong(ran * MINUTE, longest * MINUTE)), [false, true, false, true]);
});

test("HEY-548: the longest duration decides, and fewer than five say nothing", () => {
  assert.deepEqual([longestOf([1, 2, 3, 4]), longestOf([2, 9, 5, 1, 3])], [null, 9]);
});

const stepless = (finishedAt: number | null) => ({ finishedAt, step: null });

test("HEY-548: a check is quiet when no step finished in the last 5 minutes, none has, or the host cannot say", () => {
  const now = 20 * MINUTE;
  assert.deepEqual([stepless(now - 5 * MINUTE), stepless(now - 5 * MINUTE - 1), stepless(null), null].map((read) => isQuiet(read, now)), [false, true, true, true]);
  assert.equal(isQuiet(stepless(null), MINUTE), true, "no finished step is not one that ended at time 0");
});

test("HEY-278: an overrun is final at a head that had its rerun, whatever that was for, and not at a new head or one only held as red elsewhere", () => {
  const isFinal = (known?: CheckHead) => overrunAt(found(known), HEAD)?.final === true;
  assert.deepEqual((["rerun", "round", "named", "not-ours", "updated"] as const).map((step) => isFinal({ head: HEAD, step })), [true, true, true, false, false]);
  const carried = present(carryOverrun({ head: HEAD, step: "not-ours" }, found(), 0), "the check head carried from a not-ours step");
  assert.deepEqual([isFinal(), isFinal({ head: "old", step: "rerun" }), isFinal(carried)], [false, false, true]);
});

test("HEY-278: a green head is believed only when the stopped check itself was not cancelled", () => {
  const { overrun } = found().rerun;
  const read = { failing: [], failures: [], pendingRequired: [], running: [] };
  assert.deepEqual([[], [{ name: "ui", detailsUrl: "https://github.com/o/r/actions/runs/9/job/1" }], [UI]].map((cancelled) => stopStep({ ...overrun, stoppedAt: 0 }, { read: { ...read, cancelled }, now: MINUTE, busy: false })), ["passed", "passed", "rerun"], "a duplicate run's cancel is not its own");
});

test("HEY-278: a hold that comes after a rerun of the head keeps that it was made, and is the same record at every watch", () => {
  const hold: CheckHead = { head: HEAD, step: "not-ours", note: "lint is red on main" };
  const carried = present(carryOverrun(hold, { head: HEAD, step: "rerun", note: "Reran ui: a runner was lost" }, 5), "the hold carried over the head's rerun");
  assert.equal(overrunAt(found(carried), HEAD)?.final, true);
  assert.deepEqual(carryOverrun(hold, carried, 9), carried);
  assert.equal(carryOverrun(hold, { head: "old", step: "rerun" }, 5), hold);
});

test("HEY-548: the note names each check with the signal it went by and its own figures", () => {
  const read = { ...UI, quietMs: 13 * MINUTE, step: "pnpm ui:test" };
  const unread = { ...UI, name: "suite (1)", ranMs: 20 * MINUTE, longestMs: 5 * MINUTE };
  const note = (checks: (typeof UI)[]) => stoppedNote(HEAD, { stage: "stopping", checks });
  const readClause = 'ui has run 14 min on 8e702f39, with no step finished for 13 min (in "pnpm ui:test"), and its longest healthy run took 4';
  assert.equal(note([read]), `${readClause}: stopped, and it will be run again once`);
  assert.equal(note([unread]), "suite (1) has run 20 min on 8e702f39, and its longest healthy run took 5 (its steps could not be read): stopped, and it will be run again once");
  assert.equal(note([read, unread]), `${readClause}; suite (1) has run 20 min, and its longest healthy run took 5 (its steps could not be read): stopped, and it will be run again once`);
  assert.equal(reranNote(HEAD, [read, unread]), 'Reran ui and suite (1) on 8e702f39: ui ran 14 min, with no step finished for 13 min (in "pnpm ui:test"), and its longest healthy run took 4; suite (1) ran 20 min, and its longest healthy run took 5 (its steps could not be read). If it runs too long again, the worker is asked');
});

test("HEY-548: a record written before the upgrade, with only what was usual, still words its note", () => {
  const old = { name: "ui", ranMs: 14 * MINUTE, usualMs: 4 * MINUTE, detailsUrl: UI.detailsUrl };
  assert.equal(stoppedNote(HEAD, { stage: "stopping", checks: [old] }), "ui has run 14 min on 8e702f39, usually 4: stopped, and it will be run again once");
});

test("HEY-278: the end of a log is the job's own last 20 lines, also when no cancellation is written there", () => {
  const own = Array.from({ length: 25 }, (_, at) => `line ${at}`);
  assert.deepEqual(logEnd([...own, "", "##[error]The operation was canceled.", "Post job cleanup."].join("\n")), own.slice(-20));
  assert.deepEqual(logEnd([...own, "Cleaning up orphan processes", "Terminate orphan process: pid (1) (sh)"].join("\n")), own.slice(-20));
});

test("HEY-278: a hold whose checks are green again leaves only that the head was rerun, as the rerun before the hold was recorded", () => {
  const lostRunner = { for: "code", at: 0, candidates: [] } as const;
  assert.deepEqual(withoutHold({ head: HEAD, step: "not-ours", note: "lint is red on main", waitingOnMain: ["lint"], rerun: lostRunner }), { head: HEAD, step: "rerun" });
  const { rerun } = found();
  assert.deepEqual(withoutHold({ head: HEAD, step: "not-ours", rerun }), { head: HEAD, step: "rerun", rerun });
});

/** What `step` does, and what its record says it answered and how many reruns it counts. */
const answeredOf = (step: CheckStep) => ("record" in step ? [step.do, step.record.answeredTo, step.record.reruns] : [step.do]);

test("HEY-583: at a head where a check ran too long, a later failure goes to the worker or a person with no rerun, saying what it answered", () => {
  const known: CheckHead = { ...found(), step: "round", answeredTo: 1, reruns: 1 };
  const check = { name: "ui", lines: [], refusals: [], infrastructure: null, readable: true, detailsUrl: UI.detailsUrl };
  const rerun = { do: "rerun", checks: [check], record: { head: HEAD, step: "rerun", note: "Reran ui" } } as const;
  const steps: CheckStep[] = [
    { ...rerun, for: "code", own: [check], infrastructure: [] },
    { ...rerun, for: "infrastructure", own: [], infrastructure: [{ ...check, infrastructure: "a runner was lost" }] },
  ];
  const records = steps.map((step) => answeredOf(withoutAnotherRerun(step, { known, head: HEAD, answeredTo: 7 })));
  assert.deepEqual(records, [["round", 7, 1], ["name", 7, 1]]);
});

test("HEY-583: an older run's failure, shown once the stopped run is cancelled, is not the stopped check failing by itself", () => {
  const { overrun } = found().rerun;
  const older = { name: "ui", detailsUrl: "https://github.com/o/r/actions/runs/0/job/9" };
  const stepFor = (failure: typeof older) => stopStep({ ...overrun, stoppedAt: 0 }, { read: { failing: ["ui"], failures: [failure], pendingRequired: [], running: [], cancelled: [UI] }, now: MINUTE, busy: false });
  assert.deepEqual([stepFor(older), stepFor(UI)], ["rerun", "failed"]);
});

test("HEY-583: the round for an overrun says what it answered, and a hold that ends keeps the rerun count", () => {
  assert.equal(roundOn(found(), 9).answeredTo, 9);
  assert.equal(withoutHold({ head: HEAD, step: "not-ours", reruns: 2 }).reruns, 2);
});
