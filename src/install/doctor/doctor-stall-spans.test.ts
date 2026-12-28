/** HEY-50: `atomaut doctor` decides A11-364's check from the board's record of stalls in starting, with no board key. */
import assert from "node:assert/strict";
import { test } from "node:test";

import { present } from "../../lib/present.ts";
import { SPAN_CHECKS } from "../../ticket-mode/span-record/checks.ts";
import { emptySpanRecord, type Holding, observe, type SpanRecord } from "../../ticket-mode/span-record/record.ts";
import { readSpans, spanRows } from "./doctor-spans.ts";
import type { HoldingsAt } from "./doctor-spans.types.ts";
import type { Check } from "./rows/check-row.types.ts";

const MIN = 60_000;
const DAY = 86_400_000;
const NOW = Date.parse("2026-12-17T20:00:00Z");
const CHECK = present(SPAN_CHECKS.find(({ check }) => check === "A11-364#1"), "the span check entry for A11-364#1");
const stall = (since: number): Holding => ({ id: `stall from ${new Date(since).toISOString()}`, label: "1 queued run could start, 9 slots free", since });

/** A record whose board read every 2 minutes from `from` to `to`, with what `holdingAt` says holds at each reading. */
function watched(from: number, to: number, holdingAt: HoldingsAt = () => []): SpanRecord {
  let record = emptySpanRecord(from);
  for (let time = from; time <= to; time += 2 * MIN) record = observe(record, { at: time, holding: holdingAt(time), keepFromMs: CHECK.keepFromMs });
  return record;
}

const rowsOf = (record: SpanRecord): Check[] => spanRows([{ check: CHECK, read: { kind: "read", record } }], NOW);
const named = (rows: readonly Check[], name: string): Check | undefined => rows.find((row) => row.name === name);

test("HEY-50: the check is A11-364's, with the watchdog's 10 minute limit", () => {
  assert.deepEqual([CHECK.check, CHECK.row, CHECK.limitMs, CHECK.file], ["A11-364#1", "A11-364 check", 10 * MIN, "stall-spans.json"]);
});

test("HEY-50: seven covered days with the longest stall at 6 minutes pass, and the row prints the count and the longest", () => {
  const first = NOW - 5 * DAY;
  const second = NOW - 2 * DAY;
  const stallsAt = (time: number): Holding[] => [first, second].filter((since) => time >= since && time < since + (since === first ? 6 : 4) * MIN).map(stall);
  const rows = rowsOf(watched(NOW - 8 * DAY, NOW, stallsAt));
  const row = present(named(rows, "A11-364 check"), "the A11-364 check row of seven days");
  assert.equal(row.ok, true);
  assert.match(row.detail, /^pass: 2 spans read over 7 days; longest 6 min \(1 queued run could start, 9 slots free\)$/);
});

test("HEY-50: a stall from 14:20 of 10 min 30 s fails, and the row quotes the time and the length", () => {
  const start = Date.parse("2026-12-15T14:20:00Z");
  const span = { id: stall(start).id, label: stall(start).label, since: start, until: start + 10 * MIN + 30_000 };
  const record = { ...watched(NOW - 8 * DAY, NOW), spans: [span] };
  const row = present(named(rowsOf(record), "A11-364 check"), "the A11-364 check row after a stall");
  assert.equal(row.ok, false);
  assert.match(row.detail, /^fail: a stall in starting \(1 queued run could start, 9 slots free\) from 14:20Z on 2026-12-15 for 10 min 30 s, over the 10 min limit; 1 spans read$/);
  assert.equal(row.at, start);
});

test("HEY-50: a stall of exactly 10 minutes is not over the limit", () => {
  const start = NOW - DAY;
  const span = { id: stall(start).id, label: stall(start).label, since: start, until: start + 10 * MIN };
  const rows = rowsOf({ ...watched(NOW - 8 * DAY, NOW), spans: [span] });
  assert.equal(present(named(rows, "A11-364 check"), "the A11-364 check row of seven days").ok, true);
});

test("HEY-50: a stall still open for 11 minutes fails, counted to now, and says it is still open", () => {
  const start = NOW - 11 * MIN;
  const record = watched(NOW - 8 * DAY, NOW, (time) => (time >= start ? [stall(start)] : []));
  const row = present(named(rowsOf(record), "A11-364 check"), "the A11-364 check row for an open stall");
  assert.equal(row.ok, false);
  assert.match(row.detail, /for 11 min, still open/);
});

test("HEY-50: an open stall fails even in a record of 2 days", () => {
  const start = NOW - 11 * MIN;
  const record = watched(NOW - 2 * DAY, NOW, (time) => (time >= start ? [stall(start)] : []));
  const row = present(named(rowsOf(record), "A11-364 check"), "the two day A11-364 check row");
  assert.equal(row.ok, false);
});

test("HEY-50: a record of 2 days has no check row, and the record row says it covers 2 of 7 days", () => {
  const rows = rowsOf(watched(NOW - 2 * DAY, NOW));
  assert.equal(named(rows, "A11-364 check"), undefined);
  assert.equal(present(named(rows, "A11-364 record"), "the A11-364 record row").detail, "not decided: the record began 2026-12-15 at the release that keeps it, and covers 2 of 7 days");
});

test("HEY-50: a window with the board down for 3 hours has no check row, and the record row says it was down for 3 h", () => {
  const down = NOW - 3 * DAY;
  const first = watched(NOW - 8 * DAY, down);
  const joined = { ...first, covered: [...first.covered, ...watched(down + 180 * MIN, NOW).covered] };
  const rows = rowsOf(joined);
  assert.equal(named(rows, "A11-364 check"), undefined);
  assert.match(present(named(rows, "A11-364 record"), "the A11-364 record row").detail, /not decided: the board was down for 3 h of the last 7 days/);
});

test("HEY-50: a stall from before the record began is not in it, and the record row says when the record began", () => {
  const rows = rowsOf(watched(NOW - 8 * DAY, NOW));
  assert.match(present(named(rows, "A11-364 record"), "the A11-364 record row").detail, /began 2026-12-09 at the release that keeps it.*what held before it is not in it/);
  assert.match(present(named(rows, "A11-364 check"), "the A11-364 check row of seven days").detail, /^pass: 0 spans read over 7 days$/);
});

test("HEY-50: the doctor reads the record of A11-364 from the state folder only: no host file means nothing is read, and no key, fetch or port is asked", () => {
  const asked: string[] = [];
  const reads = readSpans({ ATOMAUT_HOST: "/no/such/host.json" }, (file) => { asked.push(file); return JSON.stringify(watched(NOW - 8 * DAY, NOW)); });
  assert.equal(present(reads.find(({ check }) => check.check === "A11-364#1"), "the read of the A11-364 span check").read.kind, "none");
  assert.deepEqual(asked, []);
  assert.deepEqual(spanRows(reads, NOW).filter(({ name }) => name === "A11-364 record").map(({ detail }) => detail), ["not recorded yet: the record begins at the release that keeps it"]);
});
