// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- the record is pure, fed fixed clocks
/** HEY-48: the span record, and the verdict decided from it. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { DAYS_KEPT, emptySpanRecord, observe, verdict } from "./record.ts";
import type { Holding, HoldingsAt, Reading, SpanRecord } from "./record.types.ts";

const MIN = 60_000;
const DAY = 86_400_000;
const at = (clock: string): number => Date.parse(`2026-12-17T${clock}:00Z`);
const A253: Holding = { id: "A11-253", label: "A11-253 (completing it), holding back A11-254" };
const A262: Holding = { id: "A11-262", label: "A11-262 (a person decides), holding back A11-263" };

/** The `record` with the reading at `time` folded in, of what `holding` then, for a check that keeps spans of any length. */
const see = (record: SpanRecord, time: number, holding: readonly Holding[] = []): SpanRecord => observe(record, { at: time, holding, keepFromMs: 0 });

/** The `record` with the `reading` folded in: a check that keeps only spans of its `keepFromMs` or more says so there. */
const seeKeeping = (record: SpanRecord, reading: Reading): SpanRecord => observe(record, reading);

/** The record `watched` makes up to `now`, with the readings from `gapFrom` to `resumeAt` missing: the board was down. */
function watchedWithGap(now: number, gapFrom: number, resumeAt: number): SpanRecord {
  const first = watched(now - 8 * DAY, gapFrom);
  const times = Array.from({ length: Math.floor((now - resumeAt) / (2 * MIN)) + 1 }, (_, index) => resumeAt + index * 2 * MIN);
  let record = first;
  for (const time of times) record = see(record, time);
  return record;
}

/** A record whose board read every 2 minutes from `from` to `to`, with what `holdingAt` says holds at each reading. */
function watched(from: number, to: number, holdingAt: HoldingsAt = () => []): SpanRecord {
  let record = emptySpanRecord(from);
  for (let time = from; time <= to; time += 2 * MIN) record = see(record, time, holdingAt(time));
  return record;
}

test("HEY-48: a note that stood 12 minutes is recorded as one span of 12 minutes", () => {
  const record = watched(at("09:00"), at("09:14"), (time) => (time < at("09:12") ? [A253] : []));
  assert.deepEqual(record.spans.map(({ id, since, until }) => [id, until - since]), [["A11-253", 12 * MIN]]);
  assert.deepEqual(record.open, {});
});

test("HEY-48: seven covered days with the longest span at 22 minutes pass, with the count and the longest", () => {
  const now = at("12:00");
  const start = now - 3 * DAY;
  const record = watched(now - 7 * DAY - 10 * MIN, now, (time) => (time >= start && time < start + 22 * MIN ? [A262] : []));
  const result = verdict(record, now, 30 * MIN);
  assert.equal(result.kind, "pass");
  assert.deepEqual(result.kind === "pass" ? [result.count, result.longest?.id, result.longest?.length] : [], [1, "A11-262", 22 * MIN]);
});

test("HEY-48: a span of 45 minutes from 14:20 fails and is named", () => {
  const now = at("20:00");
  const span = { ...A262, since: at("14:20"), until: at("15:05") };
  const result = verdict({ ...watched(now - 8 * DAY, now), spans: [span] }, now, 30 * MIN);
  assert.equal(result.kind, "fail");
  assert.deepEqual(result.kind === "fail" ? [result.breach.id, result.breach.since, result.breach.length, result.breach.open] : [], ["A11-262", at("14:20"), 45 * MIN, false]);
});

test("HEY-48: a span still open for 41 minutes fails, counted to now", () => {
  const now = at("12:00");
  const record = watched(now - 8 * DAY, now, (time) => (time >= now - 40 * MIN ? [{ ...A262, since: now - 41 * MIN }] : []));
  const result = verdict(record, now, 30 * MIN);
  assert.equal(result.kind, "fail");
  assert.deepEqual(result.kind === "fail" ? [result.breach.length, result.breach.open] : [], [41 * MIN, true]);
});

test("HEY-48: a span of exactly the limit is not over it", () => {
  const now = at("12:00");
  const span = { ...A262, since: at("10:00"), until: at("10:30") };
  assert.equal(verdict({ ...watched(now - 8 * DAY, now), spans: [span] }, now, 30 * MIN).kind, "pass");
});

test("HEY-48: a record of 2 days is not decided, and says it covers 2 days", () => {
  const now = at("12:00");
  const result = verdict(watched(now - 2 * DAY, now), now, 30 * MIN);
  assert.equal(result.kind, "undecided");
  assert.equal(result.kind === "undecided" ? result.coveredDays : null, 2);
});

test("HEY-48: a breach seen in a record of 2 days is a fail, not undecided", () => {
  const now = at("12:00");
  const record = watched(now - 2 * DAY, now, (time) => (time >= now - 50 * MIN ? [A262] : []));
  assert.equal(verdict(record, now, 30 * MIN).kind, "fail");
});

test("HEY-48: a window with the board down for 3 hours is not decided, and says how long and from when", () => {
  const now = at("12:00");
  const down = now - 3 * DAY;
  const result = verdict(watchedWithGap(now, down, down + 180 * MIN), now, 30 * MIN);
  assert.equal(result.kind, "undecided");
  assert.deepEqual(result.kind === "undecided" ? [result.downMs, result.longestGap?.from] : [], [180 * MIN, down]);
});

test("HEY-48: a gap shorter than the limit is counted as down time but does not stop a pass", () => {
  const now = at("12:00");
  const gapFrom = now - 3 * DAY;
  assert.equal(verdict(watchedWithGap(now, gapFrom, gapFrom + 12 * MIN), now, 30 * MIN).kind, "pass");
});

test("HEY-48: a board that stopped 3 hours ago is not decided", () => {
  const now = at("12:00");
  const result = verdict(watched(now - 8 * DAY, now - 180 * MIN), now, 30 * MIN);
  assert.equal(result.kind, "undecided");
  assert.equal(result.kind === "undecided" ? result.downMs : null, 180 * MIN);
});

test("HEY-48: a gap of 4 minutes with the span open on both sides is one span with its start kept", () => {
  let record = see(emptySpanRecord(at("09:00")), at("09:00"), [A253]);
  record = see(record, at("09:04"), [A253]);
  record = see(record, at("09:08"));
  assert.deepEqual(record.spans.map(({ since, until }) => [since, until]), [[at("09:00"), at("09:08")]]);
});

test("HEY-48: a span open when the board stopped ends at its last reading, not at the restart", () => {
  let record = see(emptySpanRecord(at("09:00")), at("10:00"), [A253]);
  record = see(record, at("12:10"));
  assert.deepEqual(record.spans.map(({ since, until }) => [since, until]), [[at("10:00"), at("10:00")]]);
});

test("HEY-48: an open span of a board that has stopped is counted to its last reading, so the window is not decided on it", () => {
  const now = at("12:00");
  const record = watched(now - 8 * DAY, now - 120 * MIN, (time) => (time >= now - 125 * MIN ? [A262] : []));
  const result = verdict(record, now, 30 * MIN);
  assert.equal(result.kind, "undecided");
});

test("HEY-48: a span stays open and keeps its start across a restart's gap", () => {
  let record = see(emptySpanRecord(at("09:00")), at("09:00"), [A253]);
  record = see(record, at("09:20"), [A253]);
  assert.equal(record.open["A11-253"]?.since, at("09:00"));
  assert.equal(record.covered.length, 2);
});

test("HEY-48: an id reported with a since opens there, and a later since for an open span is ignored", () => {
  let record = see(emptySpanRecord(at("10:00")), at("10:00"), [{ ...A262, since: at("09:30") }]);
  assert.equal(record.open["A11-262"]?.since, at("09:30"));
  record = see(record, at("10:02"), [{ ...A262, since: at("10:01") }]);
  assert.equal(record.open["A11-262"]?.since, at("09:30"));
  const later = see(emptySpanRecord(at("10:00")), at("10:00"), [{ ...A262, since: at("11:00") }]);
  assert.equal(later.open["A11-262"]?.since, at("10:00"), "a since after the reading is no later than the reading");
});

/** A record of one span of A253 from 09:00 that is no longer held at `until`, kept when it lasted 4 minutes or more. */
const recordEndingAt = (until: string): SpanRecord => {
  const started = seeKeeping(emptySpanRecord(at("09:00")), { at: at("09:00"), holding: [A253], keepFromMs: 4 * MIN });
  return seeKeeping(started, { at: at(until), holding: [], keepFromMs: 4 * MIN });
};

test("HEY-48: a span shorter than the check keeps is dropped, one at the limit is kept", () => {
  assert.equal(recordEndingAt("09:03").spans.length, 0);
  assert.equal(recordEndingAt("09:04").spans.length, 1);
});

test("HEY-48: a reading in the same minute changes nothing, so a pass writes at most once a minute", () => {
  const first = see(emptySpanRecord(at("09:00")), at("09:00"), [A253]);
  assert.equal(see(first, at("09:00") + 30_000, [A253]), first);
  assert.notEqual(see(first, at("09:01"), [A253]), first);
  assert.notEqual(see(first, at("09:00") + 30_000), first, "a span that ended is written at once");
});

test("HEY-48: spans and coverage older than the days kept are dropped", () => {
  const old = at("09:00") - (DAYS_KEPT + 1) * DAY;
  let record = see(see(emptySpanRecord(old), old, [A253]), old + 5 * MIN);
  record = see(record, at("09:00"));
  assert.deepEqual([record.spans.length, record.covered.length, record.since], [0, 1, old]);
});
