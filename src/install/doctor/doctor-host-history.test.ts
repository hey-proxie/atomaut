// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- PURE rows over text and a clock
/** HEY-37: the doctor's "host-check history" row, over the last 7 days of readings. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { hostHistoryRows } from "./doctor-host-history.ts";
import type { HistoryEntry, Reading } from "../host/host-check-history.types.ts";

const HOUR = 60 * 60_000;
const DAY = 24 * HOUR;
const NOW = Date.UTC(2026, 11, 20, 15, 0);
const PATH = "/home/me/.atomaut/host-check-history.jsonl";
const UNIT = "a11ign-tmp-prune.service";

const found = (...pairs: [string, string][]): Reading => ({ ok: true, findings: pairs.map(([unit, problem]) => ({ unit, problem })) });
const CLEAR = found();
const DIVERGED = found([UNIT, "DIVERGED"]);
const FAILED: Reading = { ok: false, why: "not asked: no systemd user manager" };

/** One entry for each of `readings`, an hour apart and ending an hour before {@link NOW}, each update starting where the one before ended. */
const chain = (...readings: Reading[]): HistoryEntry[] => readings.map((reading, index) => ({ at: NOW - (readings.length - index) * HOUR, from: `v0.${index}.0`, to: `v0.${index + 1}.0`, reading }));
const rowsOf = (entries: readonly HistoryEntry[]) => hostHistoryRows(entries.map((each) => `${JSON.stringify(each)}\n`).join(""), NOW, PATH);
const onlyRow = (entries: readonly HistoryEntry[]) => {
  const rows = rowsOf(entries);
  assert.equal(rows.length, 1);
  return rows[0]!;
};

test("a finding in two consecutive entries fails the row, naming the unit and both times, with the later time as `at`", () => {
  const row = onlyRow(chain(DIVERGED, DIVERGED));
  assert.deepEqual([row.name, row.ok, row.at], ["host-check history", false, NOW - HOUR]);
  assert.equal(row.detail, `${UNIT} was DIVERGED at 2026-12-20 13:00Z and DIVERGED at 2026-12-20 14:00Z`);
  assert.ok(row.fix, "a failing row says what to do");
});

test("each of the named classes fails it, and a change from one to another on a unit still lasted", () => {
  for (const problem of ["DIVERGED", "DRIFTED", "host-install-pending"]) {
    const same = found([UNIT, problem]);
    assert.equal(onlyRow(chain(same, same)).ok, false, problem);
  }
  const changed = onlyRow(chain(found([UNIT, "DRIFTED"]), found([UNIT, "host-install-pending"])));
  assert.match(changed.detail, /was DRIFTED at .* and host-install-pending at /);
});

test("two units that lasted are both named, each with its latest pair, and `at` is the latest of them", () => {
  const both = found([UNIT, "DIVERGED"], ["gh", "DIVERGED"]);
  const row = onlyRow(chain(both, both, DIVERGED));
  assert.equal(row.detail, `${UNIT} was DIVERGED at 2026-12-20 13:00Z and DIVERGED at 2026-12-20 14:00Z; gh was DIVERGED at 2026-12-20 12:00Z and DIVERGED at 2026-12-20 13:00Z`);
  assert.equal(row.at, NOW - HOUR);
});

test("a finding in one entry only, on two different units, or of another class gives an ok row", () => {
  assert.equal(onlyRow(chain(DIVERGED, CLEAR, DIVERGED)).ok, true);
  const other = found(["gh", "DIVERGED"]);
  assert.equal(onlyRow(chain(DIVERGED, other)).ok, true);
  const disabled = found(["a11ign-work-tick.timer", "NOT ENABLED"], ["a11ign-board-report.service", "PROGRAM MISSING"]);
  assert.equal(onlyRow(chain(disabled, disabled)).ok, true);
});

test("an ok row names how many updates it read, the releases they span, and how many readings failed", () => {
  const row = onlyRow(chain(CLEAR, FAILED, DIVERGED));
  assert.deepEqual([row.name, row.ok, row.at, row.fix], ["host-check history", true, undefined, null]);
  assert.equal(row.detail, "3 updates read in the last 7 days, v0.1.0 to v0.3.0, 1 failed reading; no DIVERGED, DRIFTED or host-install-pending finding outlasted an update");
});

test("a failed reading between two DIVERGED entries does not break the streak", () => {
  const row = onlyRow(chain(DIVERGED, FAILED, DIVERGED));
  assert.equal(row.ok, false);
  assert.match(row.detail, /was DIVERGED at 2026-12-20 12:00Z and DIVERGED at 2026-12-20 14:00Z/);
});

test("an update that left no entry is a gap that fails the row, at the entry after it", () => {
  const [first, , third] = chain(CLEAR, CLEAR, CLEAR);
  const row = onlyRow([first!, third!]);
  assert.deepEqual([row.ok, row.at], [false, third!.at]);
  assert.equal(row.detail, "a move from v0.1.0 to v0.2.0 left no entry before the one at 2026-12-20 14:00Z");
});

/** That `rows` are the one warning row, saying `why`, which the board's window for "host-check history" cannot match, so it reads the source as missing. */
function assertUnmeasured(rows: ReturnType<typeof rowsOf>, why: RegExp): void {
  assert.deepEqual(rows.map((row) => [row.name, row.ok, row.warning]), [["update readings", true, true]]);
  assert.ok(!rows[0]!.name.includes("host-check history"));
  assert.match(rows[0]!.detail, why);
}

test("a missing or empty file, and a week with no update, print only the warning row", () => {
  assertUnmeasured(hostHistoryRows(null, NOW, PATH), /no reading is kept at .*host-check-history\.jsonl yet/);
  assertUnmeasured(rowsOf([]), /no reading was kept in the last 7 days/);
  assertUnmeasured(rowsOf([{ at: NOW - 7 * DAY, from: "v0.1.0", to: "v0.2.0", reading: DIVERGED }]), /no reading was kept/);
});

test("a week whose latest reading failed is never a clear host: it prints the warning row, with the reason", () => {
  assertUnmeasured(rowsOf(chain(FAILED, FAILED)), /the latest reading failed \(2 of 2 in the last 7 days did\), so nothing says the host is clear: not asked: no systemd user manager/);
  assertUnmeasured(rowsOf(chain(CLEAR, FAILED)), /1 of 2/);
  assertUnmeasured(rowsOf(chain(DIVERGED, FAILED, FAILED)), /2 of 3/);
});

test("a move that left no entry just before the week's first one fails the row too", () => {
  const old: HistoryEntry = { at: NOW - 8 * DAY, from: "v0.1.0", to: "v0.2.0", reading: CLEAR };
  const recent: HistoryEntry = { at: NOW - HOUR, from: "v0.3.0", to: "v0.4.0", reading: CLEAR };
  const row = onlyRow([old, recent]);
  assert.deepEqual([row.ok, row.at], [false, recent.at]);
  assert.match(row.detail, /a move from v0\.2\.0 to v0\.3\.0 left no entry/);
});

test("a gap among failed readings still fails the row", () => {
  const [first, , third] = chain(FAILED, FAILED, FAILED);
  assert.equal(onlyRow([first!, third!]).ok, false);
});

test("an entry older than 7 days is not read: a finding it shares with the first one of the week does not fail the row", () => {
  const old: HistoryEntry = { at: NOW - 7 * DAY - 1, from: "v0.0.0", to: "v0.1.0", reading: DIVERGED };
  const recent: HistoryEntry = { at: NOW - HOUR, from: "v0.1.0", to: "v0.2.0", reading: DIVERGED };
  assert.equal(onlyRow([old, recent]).ok, true);
  assert.equal(onlyRow([{ ...old, at: NOW - 7 * DAY + 1 }, recent]).ok, false);
});
