/** A predictions file scored against the labels. */
import assert from "node:assert/strict";
import { test } from "node:test";

import { A_WAKE, answering, asAnswered,asPredictions, inOrder, SHEET, sheetOf, UNREADABLE } from "../triage-sample.test.support.ts";
import { BAR, renderScore, scoreTriage, WEEK2_BAR } from "./score.ts";

const classOf = (score: ReturnType<typeof scoreTriage>, cause: string) => score.classes.find((one) => one.cause === cause) as ReturnType<typeof scoreTriage>["classes"][number];

test("predictions equal to the labels score 100% and 0 missed wakes, with and without the unreadable rows", () => {
  const score = scoreTriage(SHEET, asPredictions());
  assert.equal(score.withExcluded.n, 100);
  assert.equal(score.withExcluded.agree, 100);
  assert.equal(score.withoutExcluded.n, 94);
  assert.equal(score.withoutExcluded.agree, 94);
  assert.deepEqual([score.withExcluded.missedWakes, score.withoutExcluded.missedWakes], [[], []]);
  assert.match(renderScore(score), /agreement 100\/100 \(100\.0%\).*missed wakes 0/);
  assert.notEqual(scoreTriage(SHEET, answering(A_WAKE.position, "digest")).withExcluded.agree, 100, "control: a changed row moves the agreement");
});

test("ONE wake predicted digest is exactly one missed wake, in that row's class, and that class's bar reads fail", () => {
  const before = scoreTriage(SHEET, asPredictions());
  assert.equal(classOf(before, "answer-owed").bar.passed, true, "positive control: the class passes when nothing is missed");
  const after = scoreTriage(SHEET, answering(A_WAKE.position, "digest"));
  assert.deepEqual(after.withExcluded.missedWakes, [A_WAKE.position]);
  assert.deepEqual(classOf(after, "answer-owed").missedWakes, [A_WAKE.position]);
  assert.deepEqual(classOf(after, "answer-owed").bar, { passed: false, verdict: "fail: missed a wake" });
  assert.deepEqual(after.classes.filter((one) => one.missedWakes.length > 0).map((one) => one.cause), ["answer-owed"], "no other class is touched");
  assert.deepEqual(after.classes.filter((one) => one.cause !== "answer-owed").map((one) => one.bar), before.classes.filter((one) => one.cause !== "answer-owed").map((one) => one.bar));
  assert.deepEqual(scoreTriage(SHEET, answering(A_WAKE.position, "drop")).withExcluded.missedWakes, [A_WAKE.position], "a wake predicted drop is missed too");
  assert.equal(after.withExcluded.confusion.wake.digest, 1);
});

test("the bar: five readable rows and no miss; a class under five fails and says why; no wake row is a pass that says it is untested", () => {
  const score = scoreTriage(SHEET, asPredictions());
  assert.equal(BAR.minRows, 5);
  const readable = (cause: string) => SHEET.filter((row) => row.cause === cause && !row.excluded).length;
  assert.deepEqual([readable("pr-codeowner-review-missing"), readable("row-call-count-signal")], [5, 4], "the two sides of the boundary exist in the fixture");
  assert.equal(classOf(score, "row-call-count-signal").bar.verdict, "fail: fewer than 5 readable rows");
  assert.match(classOf(score, "pr-codeowner-review-missing").bar.verdict, /^candidate \(no wake row in the class/);
  assert.equal(classOf(score, "answer-owed").bar.verdict, "candidate");
  assert.equal(classOf(score, "org-health").wakeRows, 3);
  assert.deepEqual(score.classes.filter((one) => one.bar.passed).map((one) => one.cause).toSorted(inOrder), ["answer-owed", "org-health", "pr-checks-failing", "pr-codeowner-review-missing"]);
  assert.equal(classOf(score, "(no cause)"), undefined, "the unreadable rows are in no class");
});

test("a prediction file that is partial, duplicated, outside the sheet or off the labels is REFUSED, not scored", () => {
  assert.equal(scoreTriage(SHEET, asPredictions()).withExcluded.n, 100, "positive control: the same rows, whole, score");
  assert.throws(() => scoreTriage(SHEET, asPredictions().slice(1)), /99 predictions for 100 rows/);
  const duplicated = asPredictions();
  duplicated[99] = { ...duplicated[0] };
  assert.throws(() => scoreTriage(SHEET, duplicated), /position 1 is predicted twice/, "100 rows with a duplicate, so one position is missing");
  assert.throws(() => scoreTriage(SHEET, answering(7, "maybe")), /position 7: label "maybe" is not one of wake \| digest \| drop/);
  assert.throws(() => scoreTriage(SHEET, answering(7, undefined)), /position 7/);
  assert.throws(() => scoreTriage(SHEET, [...asPredictions().slice(1), { position: 101, label: "wake" }]), /position 101 is not a row/);
  assert.throws(() => scoreTriage(SHEET, { rows: [] }), /must be a JSON array/);
  assert.throws(() => scoreTriage(SHEET, [...asPredictions().slice(1), null]), /position undefined is not a row/);
});

test("the figures with and without the unreadable rows differ by exactly those rows", () => {
  const score = scoreTriage(SHEET, answering(UNREADABLE[0], "digest"));
  assert.equal(score.withExcluded.n - score.withoutExcluded.n, UNREADABLE.length);
  assert.equal(score.withExcluded.agree - score.withoutExcluded.agree, UNREADABLE.length - 1, "five of the six agree");
  assert.equal(score.withExcluded.confusion.wake.wake - score.withoutExcluded.confusion.wake.wake, UNREADABLE.length - 1);
  assert.equal(score.withExcluded.confusion.wake.digest - score.withoutExcluded.confusion.wake.digest, 1);
  assert.deepEqual([score.withExcluded.missedWakes, score.withoutExcluded.missedWakes], [[UNREADABLE[0]], []], "a miss among the unreadable rows counts only WITH them");
  assert.deepEqual(score.excluded.positions, UNREADABLE);
  assert.deepEqual(score.excluded.predicted[0], { position: UNREADABLE[0], label: "wake", predicted: "digest" });
  assert.ok(score.classes.every((one) => one.missedWakes.length === 0), "and in no class's bar");
  const printed = renderScore(score);
  assert.match(printed, /WITH the six unreadable rows: n 100/);
  assert.match(printed, /WITHOUT them .*: n 94/);
});

test("the week-2 bar: 20 wake rows and no miss pass; ONE miss fails whatever the count; under 20 is not testable, and not a failure", () => {
  const rows = sheetOf(20);
  assert.deepEqual(scoreTriage(rows, asAnswered(rows), WEEK2_BAR).classes[0].bar, { passed: true, verdict: "candidate" });
  assert.deepEqual(scoreTriage(rows, asAnswered(rows, [7]), WEEK2_BAR).classes[0].bar, { passed: false, verdict: "fail: missed a wake" });
  const short = sheetOf(19);
  assert.deepEqual(scoreTriage(short, asAnswered(short), WEEK2_BAR).classes[0].bar, { passed: false, verdict: "not testable this window: 19 wake rows, need 20" });
  assert.deepEqual(scoreTriage(short, asAnswered(short, [7]), WEEK2_BAR).classes[0].bar, { passed: false, verdict: "fail: missed a wake" }, "a miss outranks the count: a short class with a miss is a fail");
  assert.equal(scoreTriage(short, asAnswered(short)).classes[0].bar.passed, true, "control: the frozen BAR reads the same 19 as a candidate, so the 20 is WEEK2_BAR's and not a side effect");
  assert.equal(scoreTriage(SHEET, asPredictions()).bar, BAR, "the default bar is the frozen one");
});

test("the printed bar names the bar it read: the frozen sheet's words are unchanged, and the week-2 bar names its wake rows", () => {
  const frozenScore = scoreTriage(SHEET, asPredictions());
  assert.match(renderScore(frozenScore), /per cause class \(>= 5 readable rows and no missed wake; a pass is a candidate, never proved\)/);
  const rows = sheetOf(20);
  const week2Score = scoreTriage(rows, asAnswered(rows), WEEK2_BAR);
  assert.match(renderScore(week2Score), /per cause class \(>= 20 wake rows and no missed wake; a pass is a candidate, never proved\)/);
});
