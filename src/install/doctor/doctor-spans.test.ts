/** HEY-48: `atomaut doctor` decides A11-347's check from the board's span record, with no board key. */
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
const A262: Holding = { id: "A11-262", label: "A11-262 (a person decides), holding back A11-263" };
const [CHECK] = SPAN_CHECKS;

/** A record whose board read every 2 minutes from `from` to `to`, with what `holdingAt` says holds at each reading. */
function watched(from: number, to: number, holdingAt: HoldingsAt = () => []): SpanRecord {
  let record = emptySpanRecord(from);
  for (let time = from; time <= to; time += 2 * MIN) record = observe(record, { at: time, holding: holdingAt(time), keepFromMs: 0 });
  return record;
}

const rowsOf = (record: SpanRecord): Check[] => spanRows([{ check: CHECK, read: { kind: "read", record } }], NOW);
const named = (rows: readonly Check[], name: string): Check | undefined => rows.find((row) => row.name === name);

test("HEY-48: seven covered days with the longest span at 22 minutes pass, and the row prints the count and the longest", () => {
  const start = NOW - 3 * DAY;
  const rows = rowsOf(watched(NOW - 8 * DAY, NOW, (time) => (time >= start && time < start + 22 * MIN ? [A262] : [])));
  const row = present(named(rows, "A11-347 check"), "the A11-347 check row of seven days");
  assert.equal(row.ok, true);
  assert.match(row.detail, /^pass: 1 spans read over 7 days; longest 22 min \(A11-262 \(a person decides\), holding back A11-263\)$/);
  assert.match(present(named(rows, "A11-347 record"), "the A11-347 record row").detail, /^the record began 2026-12-09 at the release that keeps it/);
});

test("HEY-48: a span of 45 minutes from 14:20 fails, and the row quotes the ticket, the time and the length, with its start", () => {
  const start = Date.parse("2026-12-15T14:20:00Z");
  const span = { ...A262, since: start, until: start + 45 * MIN };
  const rows = rowsOf({ ...watched(NOW - 8 * DAY, NOW), spans: [span] });
  const row = present(named(rows, "A11-347 check"), "the A11-347 check row after a span");
  assert.equal(row.ok, false);
  assert.match(row.detail, /A11-262.*14:20Z.*45 min.*over the 30 min limit/);
  assert.equal(row.at, start);
  assert.equal(typeof row.fix, "string");
});

test("HEY-48: a span still open for 41 minutes fails, and says it is still open", () => {
  const record = watched(NOW - 8 * DAY, NOW, (time) => (time >= NOW - 40 * MIN ? [{ ...A262, since: NOW - 41 * MIN }] : []));
  const row = present(named(rowsOf(record), "A11-347 check"), "the A11-347 check row for an open span");
  assert.equal(row.ok, false);
  assert.match(row.detail, /for 41 min, still open/);
});

test("HEY-48: a record of 2 days has no row named for the check, and says it covers 2 of 7 days and when it began", () => {
  const rows = rowsOf(watched(NOW - 2 * DAY, NOW));
  assert.equal(named(rows, "A11-347 check"), undefined);
  const record = present(named(rows, "A11-347 record"), "the A11-347 record row");
  assert.equal(record.detail, "not decided: the record began 2026-12-15 at the release that keeps it, and covers 2 of 7 days");
  assert.deepEqual([record.ok, record.warning], [true, true]);
});

test("HEY-48: a window with the board down for 3 hours has no row named for the check, and says it was down for 3 h", () => {
  const down = NOW - 3 * DAY;
  const first = watched(NOW - 8 * DAY, down);
  const resume = down + 180 * MIN;
  const record = watched(resume, NOW);
  const joined = { ...first, covered: [...first.covered, ...record.covered] };
  const rows = rowsOf(joined);
  assert.equal(named(rows, "A11-347 check"), undefined);
  assert.equal(present(named(rows, "A11-347 record"), "the A11-347 record row").detail, `not decided: the board was down for 3 h of the last 7 days (longest gap 3 h from ${new Date(down).toISOString().slice(11, 16)}Z)`);
});

test("HEY-48: an incident from before the record began is not in it, and the record row says when it began", () => {
  const rows = rowsOf(watched(NOW - 8 * DAY, NOW));
  assert.match(present(named(rows, "A11-347 record"), "the A11-347 record row").detail, /began 2026-12-09 at the release that keeps it.*what held before it is not in it/);
  assert.match(present(named(rows, "A11-347 check"), "the A11-347 check row of seven days").detail, /^pass: 0 spans read over 7 days$/);
});

test("HEY-48: no file yet, and a file that cannot be read, name no check row and say so", () => {
  const none = spanRows([{ check: CHECK, read: { kind: "none" } }], NOW);
  assert.deepEqual(none.map(({ name, detail }) => [name, detail]), [["A11-347 record", "not recorded yet: the record begins at the release that keeps it"]]);
  const bad = spanRows([{ check: CHECK, read: { kind: "unreadable", path: "/s/tickets/no-run-spans.json", why: "Unexpected token" } }], NOW);
  assert.deepEqual([bad[0]?.name, bad[0]?.warning], ["A11-347 record", true]);
  assert.match(bad[0].detail, /\/s\/tickets\/no-run-spans\.json cannot be read \(Unexpected token\)/);
});

test("HEY-48: the verdict is read from the state folder the host file names, with no board key and no port", () => {
  const reads: string[] = [];
  const record = watched(NOW - 8 * DAY, NOW);
  const environment = { ATOMAUT_HOST: "/no/such/host.json" };
  assert.deepEqual(readSpans(environment, (file) => { reads.push(file); return JSON.stringify(record); }).map(({ read }) => read.kind), ["none", "none"], "no host file, no state folder to read");
  assert.deepEqual(reads, []);
});
