import assert from "node:assert/strict";
import { test } from "node:test";

import { DAY, decision, given, HOUR, NOW, readingOf, refused, rowFor, underFloor } from "./decision-lines.test.support.ts";
import { formatConfidenceReading } from "./reading-table.ts";


test("one row per use and question, each counting the decisions that asked it", () => {
  const reading = readingOf([
    decision("model-routing", { score: given(3, 0.9), subsystems: given("no", 0.9) }),
    decision("model-routing", { score: given(4, 0.9) }),
    decision("wake-triage", { score: given(2, 0.9) }),
  ]);
  assert.equal(reading.decisions, 3);
  assert.deepEqual(reading.rows.map((r) => [r.use, r.question, r.asked]), [
    ["model-routing", "score", 2], ["model-routing", "subsystems", 1], ["wake-triage", "score", 1],
  ]);
});

test("the under-floor share counts answers the floor held back and NOT a 422, a refusal or a timeout", () => {
  const reading = readingOf([
    decision("model-routing", { score: underFloor(0.61) }),
    decision("model-routing", { score: refused("the API answered HTTP 422") }),
    decision("model-routing", { score: refused("the request timed out") }),
    decision("model-routing", { score: given(4, 0.95) }),
  ]);
  const row = rowFor(reading, "score");
  assert.equal(row.asked, 4);
  assert.equal(row.underFloor, 1, "only the answer carrying a confidence and an `asked` fell for the floor");
  assert.equal(row.otherFallback, 2, "the 422 and the timeout are counted apart");
  assert.equal(row.underFloorShare, 0.25);
});

test("a question that only ever 422s has no confidence and no under-floor share, so it is not read as confident", () => {
  const reading = readingOf([decision("model-routing", { score: refused() }), decision("model-routing", { score: refused() })]);
  const row = rowFor(reading, "score");
  assert.deepEqual([row.asked, row.underFloor, row.otherFallback, row.answered], [2, 0, 2, 0]);
  assert.equal(row.meanConfidence, undefined);
  assert.equal(row.medianConfidence, undefined);
});

test("mean and median run over every answer that carried a confidence, the held-back ones included", () => {
  const oddReading = readingOf([
    decision("model-routing", { score: given(3, 0.9) }),
    decision("model-routing", { score: underFloor(0.5) }),
    decision("model-routing", { score: given(3, 1) }),
    decision("model-routing", { score: refused() }),
  ]);
  const odd = rowFor(oddReading, "score");
  assert.equal(odd.answered, 3);
  assert.ok(Math.abs((odd.meanConfidence ?? NaN) - 0.8) < 1e-9, `mean ${odd.meanConfidence}`);
  assert.equal(odd.medianConfidence, 0.9, "the middle of 0.5, 0.9 and 1, which is not the mean");
  const evenReading = readingOf([decision("model-routing", { score: given(3, 0.4) }), decision("model-routing", { score: given(3, 0.6) })]);
  const even = rowFor(evenReading, "score");
  assert.ok(Math.abs((even.medianConfidence ?? NaN) - 0.5) < 1e-9, "an even count takes the middle two's mean");
});

test("the window keeps `[now - windowMs, now]` and leaves out older lines and lines from the future", () => {
  const lines = [
    decision("model-routing", { score: given(3, 0.9) }, { at: NOW - DAY - 1 }),
    decision("model-routing", { score: given(3, 0.9) }, { at: NOW - DAY }),
    decision("model-routing", { score: given(3, 0.9) }, { at: NOW }),
    decision("model-routing", { score: given(3, 0.9) }, { at: NOW + 1 }),
  ];
  assert.equal(readingOf(lines).decisions, 2, "the one on the start and the one at `now`");
  assert.equal(rowFor(readingOf(lines), "score").asked, 2);
  assert.equal(readingOf(lines, { windowMs: 1 }).decisions, 1, "a narrower window drops the one a day old");
});

test("a line it cannot read is counted and named by position, and a blank line or an outcome line is not one", () => {
  const lines = [
    JSON.stringify(decision("model-routing", { score: given(3, 0.9) })),
    "{not json",
    JSON.stringify({ use: "model-routing", id: "row-1", outcome: "route sonnet/high via jev", at: NOW - HOUR }),
    "",
    "null",
    JSON.stringify(["an", "array"]),
    JSON.stringify({ use: "model-routing", at: NOW - HOUR, answers: { score: { value: 3, fellBack: "yes" } } }),
    JSON.stringify({ use: "model-routing", at: "yesterday", answers: {} }),
  ];
  const reading = readingOf(lines);
  assert.deepEqual(reading.unreadable, { count: 5, lines: [2, 5, 6, 7, 8] });
  assert.equal(reading.decisions, 1, "the readable decision is still counted: an unreadable neighbour does not void the reading");
  assert.match(formatConfidenceReading(reading), /5 log lines could not be read and are not in this reading: line 2, 5, 6, 7, 8\./);
});

test("an unreadable line is named even when it is older than the window, because its time cannot be known", () => {
  assert.equal(readingOf(["{not json"], { windowMs: 1 }).unreadable.count, 1);
});

test("the provider absent is an empty reading that says so, and without any unreadable line says nothing more", () => {
  const reading = readingOf([]);
  assert.deepEqual([reading.decisions, reading.rows, reading.unreadable], [0, [], { count: 0, lines: [] }]);
  assert.match(formatConfidenceReading(reading), /\nno provider decisions in the window$/);
  assert.equal(formatConfidenceReading(readingOf(["{not json"])).includes("no provider decisions in the window"), true, "an empty reading still names what it could not read");
  assert.match(formatConfidenceReading(readingOf(["{not json"])), /1 log line could not be read and is not in this reading: line 1\./);
});

test("the floor beside a row is the latest one a held-back answer named, else the host's declared one, else not known", () => {
  const reading = readingOf([
    decision("model-routing", { score: underFloor(0.5, 0.9), subsystems: given("no", 0.9), covered: given("no", 1) }, { at: NOW - 2 * HOUR }),
    decision("model-routing", { score: underFloor(0.6, 0.7) }, { at: NOW - HOUR }),
    decision("model-routing", { score: underFloor(0.4, 0.8) }, { at: NOW - 3 * HOUR }),
  ], { declaredFloor: 0.7 });
  assert.deepEqual(rowFor(reading, "score").floor, { value: 0.7, from: "lines" }, "the newest line's, not the last one read");
  assert.deepEqual(rowFor(reading, "subsystems").floor, { value: 0.7, from: "declared" });
  const covered = readingOf([decision("model-routing", { covered: given("no", 1) })]);
  assert.equal(rowFor(covered, "covered").floor, undefined);
});
