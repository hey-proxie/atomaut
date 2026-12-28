import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { test } from "node:test";

import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { PASS_RATE, QUEUE_FAILURES, readingOf } from "./reading.test.support.ts";
import { ACT, LATE_GRACE_DAYS, loadReadings, PERIODS_KEPT, readingsStatePath, recordReading, repeatedMisses, saveReadings, STALE_AFTER_CADENCES } from "./state.ts";
import type { ReadingsRecord } from "./state.types.ts";

const WEEK = 7 * 86_400_000;
const DAY = 86_400_000;
/** The record after the sweep sees these `readings`, in this order. */
const seen = (...readings: Parameters<typeof recordReading>[1][]): ReadingsRecord => {
  let record = {} as ReadingsRecord;
  for (const reading of readings) record = recordReading(record, reading);
  return record;
};
/** The day after the later period starts: the board reads the Monday the week's reading is published. */
const NOW = Date.parse("2026-12-08T09:00:00Z");
/** The signals the sweep gives for the `readings` seen in this order, at {@link NOW}. */
const signalsOf = (...readings: Parameters<typeof recordReading>[1][]) => repeatedMisses(seen(...readings), NOW);
/**
 * The period of each reading kept under `ci-health`, oldest first.
 * @param record the readings record the periods are read from
 */
const periodsOf = (record: ReadingsRecord): string[] => record["ci-health"].map((each) => each.period);

test("A11-548: a target missed in two consecutive periods is exactly one target-missed signal, naming both readings and the target", () => {
  const record = seen(readingOf("2026-11-23", { misses: [{ ...PASS_RATE, value: "70%" }] }), readingOf("2026-11-30", { misses: [PASS_RATE] }));
  assert.deepEqual(repeatedMisses(record, NOW), [{
    kind: "target-missed", key: null, since: Date.parse("2026-11-30"), act: ACT,
    reason: "acme/app: First-run pass rate missed two readings running: 70% (2026-11-23), 72% (2026-11-30); target at least 80%",
  }]);
  assert.equal(ACT, "no board action: a target the chairman set; the reading is in the announcements channel");
});

test("A11-548: one period, a target met in the later period, and a target missed only in the earlier one give no signal", () => {
  assert.deepEqual(signalsOf(readingOf("2026-11-30")), [], "one period is not two running");
  assert.deepEqual(signalsOf(readingOf("2026-11-23"), readingOf("2026-11-30", { misses: [] })), [], "met in the later period");
  assert.deepEqual(signalsOf(readingOf("2026-11-23", { misses: [] }), readingOf("2026-11-30")), [], "missed only in the later period");
  assert.deepEqual(signalsOf(readingOf("2026-11-23", { misses: [PASS_RATE] }), readingOf("2026-11-30", { misses: [QUEUE_FAILURES] })), [], "a different target is not the same miss");
  assert.deepEqual(repeatedMisses({}, NOW), []);
});

test("A11-548: a period the board did not see breaks the run: a gap of two cadences gives none, and the next miss starts counting again", () => {
  const gapped = seen(readingOf("2026-11-16"), readingOf("2026-11-30"));
  assert.deepEqual(repeatedMisses(gapped, NOW), [], "P and P minus two weeks are not consecutive");
  const resumed = recordReading(gapped, readingOf("2026-12-07"));
  assert.equal(repeatedMisses(resumed, Date.parse("2026-12-08T09:00:00Z")).length, 1, "the two newest periods are one cadence apart again");
  assert.deepEqual(signalsOf(readingOf("2026-11-30"), readingOf("2026-12-02")), [], "two periods closer than a cadence are not consecutive either");
});

test("A11-548: a met target clears the signal at the next reading, since the list is what the record holds now", () => {
  const twice = seen(readingOf("2026-11-23"), readingOf("2026-11-30"));
  assert.equal(repeatedMisses(twice, NOW).length, 1);
  const met = recordReading(twice, readingOf("2026-12-07", { misses: [] }));
  assert.deepEqual(repeatedMisses(met, Date.parse("2026-12-08T09:00:00Z")), []);
  const missedAgain = recordReading(met, readingOf("2026-12-14"));
  assert.deepEqual(repeatedMisses(missedAgain, Date.parse("2026-12-15T09:00:00Z")), [], "after a met period one miss is one miss");
});

test("A11-548: three periods missing the same target give one signal, from the last two", () => {
  const record = seen(readingOf("2026-11-16", { misses: [{ ...PASS_RATE, value: "60%" }] }), readingOf("2026-11-23", { misses: [{ ...PASS_RATE, value: "70%" }] }), readingOf("2026-11-30"));
  const signals = repeatedMisses(record, NOW);
  assert.equal(signals.length, 1);
  assert.match(signals[0].reason, /70% \(2026-11-23\), 72% \(2026-11-30\)/);
});

test("A11-548: two targets missed in both periods are two signals, one for each, and the reading's name orders readings", () => {
  const both = [PASS_RATE, QUEUE_FAILURES];
  const record = seen(readingOf("2026-11-23", { misses: both }), readingOf("2026-11-30", { misses: both }), readingOf("2026-11-23", { misses: [PASS_RATE], over: { name: "token-cost" } }), readingOf("2026-11-30", { misses: [PASS_RATE], over: { name: "token-cost" } }));
  assert.equal(repeatedMisses(record, NOW).length, 3);
});

test("A11-548: a reading of the same period seen again replaces what was kept of it, and one older than both kept periods is left out", () => {
  const first = seen(readingOf("2026-11-23"), readingOf("2026-11-30", { misses: [QUEUE_FAILURES] }));
  const rerun = recordReading(first, readingOf("2026-11-30", { misses: [PASS_RATE] }));
  assert.deepEqual(rerun["ci-health"].map((each) => each.period), ["2026-11-23", "2026-11-30"]);
  assert.equal(repeatedMisses(rerun, NOW).length, 1, "the second slot's reading of the week is the one kept");
  assert.equal(recordReading(rerun, readingOf("2026-11-09")), rerun, "an earlier period changes nothing");
  assert.equal(recordReading(rerun, readingOf("2026-11-30", { misses: [PASS_RATE] }))["ci-health"].length, PERIODS_KEPT);
});

test("A11-548: a week with no reading breaks the run: the signal stands until the next period ends with no reading and its day of grace, and is then dropped", () => {
  const record = seen(readingOf("2026-11-23"), readingOf("2026-11-30"));
  const next = Date.parse("2026-11-30") + WEEK;
  assert.equal(repeatedMisses(record, next).length, 1, "the next period has begun: its reading may still come");
  const edge = Date.parse("2026-11-30") + STALE_AFTER_CADENCES * WEEK + LATE_GRACE_DAYS * DAY;
  assert.equal(repeatedMisses(record, edge).length, 1, "at the edge of the grace it stands");
  assert.deepEqual(repeatedMisses(record, edge + 1), [], "a period ended with no reading, so no signal is kept for the one before");
  const resumed = recordReading(record, readingOf("2026-12-14"));
  assert.deepEqual(repeatedMisses(resumed, Date.parse("2026-12-14")), [], "a reading after the gap starts counting again from one");
});

test("A11-548: the record is written whole and read back, a missing file is no record, and one that is not a record throws", () => {
  const directory = temporaryDirectory("readings-state-");
  assert.deepEqual(loadReadings(directory), {});
  const record = seen(readingOf("2026-11-23"), readingOf("2026-11-30"));
  saveReadings(directory, record);
  assert.deepEqual(loadReadings(directory), record);
  for (const bad of ["not json", "[]", JSON.stringify({ "ci-health": [{ period: "2026-13-01", cadenceDays: 7, misses: [] }] }), JSON.stringify({ x: [{ period: "2026-11-30", cadenceDays: 7, misses: [{ id: "a" }] }] })]) {
    writeFileSync(readingsStatePath(directory), bad);
    assert.throws(() => loadReadings(directory));
  }
});

test("HEY-388: a period that arrives late takes its place between or before those held", () => {
  const before = seen(readingOf("2026-11-30"), readingOf("2026-11-23"));
  assert.deepEqual(periodsOf(before), ["2026-11-23", "2026-11-30"], "before the only one");
  const between = seen(readingOf("2026-11-16"), readingOf("2026-11-30"), readingOf("2026-11-23"));
  assert.deepEqual(periodsOf(between), ["2026-11-23", "2026-11-30"], "between the two");
});
