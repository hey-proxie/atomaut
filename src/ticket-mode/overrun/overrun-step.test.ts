// eslint-disable-next-line clean-code-book/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- pure functions
import { test } from "node:test";
import assert from "node:assert/strict";
import type { CheckHead } from "../board-view/view-types-and-filters.ts";
import { carryOverrun, isOverlong, overrunAt, overrunFound, stopStep, usualOf } from "./overrun-step.ts";
import { logEnd, stoppedNote } from "./overrun-words.ts";

const MINUTE = 60_000;
const HEAD = "8e702f39".padEnd(40, "0");
const UI = { name: "ui", ranMs: 14 * MINUTE, usualMs: 4 * MINUTE, detailsUrl: "https://github.com/o/r/actions/runs/1/job/2" };
const found = (known?: CheckHead) => overrunFound(known, { head: HEAD, overdue: [UI], now: 0 });

test("HEY-278: too long is over 10 minutes and over three times the usual, both", () => {
  assert.deepEqual([[10, 1], [11, 1], [12, 4], [13, 4]].map(([ran, usual]) => isOverlong(ran * MINUTE, usual * MINUTE)), [false, true, false, true]);
});

test("HEY-278: the usual duration is the median, and fewer than five say nothing", () => {
  assert.deepEqual([usualOf([1, 2, 3, 4]), usualOf([9, 1, 5, 2, 3]), usualOf([1, 2, 3, 5, 9, 9])], [null, 3, 4]);
});

test("HEY-278: an overrun is final at a head that had its rerun, whatever that was for, and not at a new head or one only held as red elsewhere", () => {
  const isFinal = (known?: CheckHead) => overrunAt(found(known), HEAD)?.final === true;
  assert.deepEqual((["rerun", "round", "named", "not-ours", "updated"] as const).map((step) => isFinal({ head: HEAD, step })), [true, true, true, false, false]);
  assert.deepEqual([isFinal(), isFinal({ head: "old", step: "rerun" }), isFinal(carryOverrun({ head: HEAD, step: "not-ours" }, found(), 0)!)], [false, false, true]);
});

test("HEY-278: a green head just after the cancel is read again before it is believed", () => {
  const { overrun } = found().rerun;
  const read = { failing: [], failures: [], pendingRequired: [], running: [] };
  assert.deepEqual([1, 2].map((minutes) => stopStep({ ...overrun, stoppedAt: 0 }, { read, now: minutes * MINUTE, busy: false })), ["wait", "passed"]);
});

test("HEY-278: the note names each check that ran too long, with its own figures", () => {
  const checks = [UI, { ...UI, name: "suite (1)", ranMs: 20 * MINUTE, usualMs: 5 * MINUTE }];
  assert.equal(stoppedNote(HEAD, { stage: "stopping", checks }), "ui and suite (1) have run 14 and 20 min on 8e702f39, usually 4 and 5: stopped, and it will be run again once");
});

test("HEY-278: the end of a log is the job's own last 20 lines, also when no cancellation is written there", () => {
  const own = Array.from({ length: 25 }, (_, at) => `line ${at}`);
  assert.deepEqual(logEnd([...own, "", "##[error]The operation was canceled.", "Post job cleanup."].join("\n")), own.slice(-20));
  assert.deepEqual(logEnd([...own, "Cleaning up orphan processes", "Terminate orphan process: pid (1) (sh)"].join("\n")), own.slice(-20));
});
