// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- pure readers over facts in memory
/** HEY-37: the board's 7-day window over the doctor's "host-check history" row, as `hostHistoryRows` prints it: the After-merge check of this ticket, and through it A11-354's. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { hostHistoryRows } from "../../install/doctor/doctor-host-history.ts";
import type { HistoryEntry } from "../../install/host/host-check-history.types.ts";
import { doctorLineOf } from "./host-doctor.ts";
import { parseObserve, watchWindows, type ObserveFacts } from "./observe.ts";
import type { CheckRecord, ChecksFile } from "./checks.ts";

const DAY = 24 * 60 * 60_000;
const BEGAN = Date.UTC(2026, 11, 20, 12, 0);

/** One entry for each day in `days` counted from {@link BEGAN}, each update starting where the one before ended, with `gh` DIVERGED on the days in `diverged`. */
const entriesOn = (days: readonly number[], diverged: readonly number[] = []): HistoryEntry[] => days.map((day, index) => ({
  at: BEGAN + day * DAY, from: `v0.${index}.0`, to: `v0.${index + 1}.0`, reading: { ok: true, findings: diverged.includes(day) ? [{ unit: "gh", problem: "DIVERGED" }] : [] },
}));


/** The check after the board read the doctor once a day, from the first day to the window's end, over the `entries` written by then. */
function throughTheWeek(entries: readonly HistoryEntry[]): CheckRecord {
  let file = historyCheck();
  for (const day of [1, 2, 3, 4, 5, 6, 7]) file = watchDay(file, entries, BEGAN + day * DAY);
  const after = file;
  return after.checks["HEY-37#1"]!;
}

/**
 * The file after the board read the doctor at `now`, over the `entries` written by then.
 * @param file the checks file to read the window of
 * @param entries the history entries written so far
 * @param now the time the doctor is read at, in milliseconds
 */
function watchDay(file: ChecksFile, entries: readonly HistoryEntry[], now: number): ChecksFile {
  const text = entries.filter((entry) => entry.at <= now).map((entry) => `${JSON.stringify(entry)}\n`).join("");
  const lines = hostHistoryRows(text, now, "/h/host-check-history.jsonl").map(doctorLineOf);
  const facts: ObserveFacts = { dependencyTickets: {}, queue: { entries: [] }, reviewOn: () => null, doctor: (host) => (host === "here" ? lines : null) };
  return watchWindows(file, facts, now);
}

/** The ticket's check as its plan writes it, its window begun as the change was installed. */
function historyCheck(): ChecksFile {
  const spec = parseObserve('doctor here "host-check history"', { pass: "absent", window: "7d" });
  assert.ok(typeof spec === "object", String(spec));
  const check: CheckRecord = { id: "HEY-37#1", key: "HEY-37", url: null, line: "a line", owner: null, runner: "board", listedAt: BEGAN, state: "open", observe: { spec, from: BEGAN, began: BEGAN } };
  return { checks: { [check.id]: check } };
}

test("a clean week of updates passes the check, citing what was read", () => {
  const check = throughTheWeek(entriesOn([0.5, 2, 4, 6.5], [2]));
  assert.deepEqual([check.state, check.closedBy], ["passed", "board"]);
  assert.match(check.result ?? "", /updates read in the last 7 days/);
});

test("a finding that lasts across two updates inside the window fails it, naming the unit", () => {
  const check = throughTheWeek(entriesOn([0.5, 2, 4], [2, 4]));
  assert.equal(check.state, "failed");
  assert.match(check.result ?? "", /gh was DIVERGED/);
});

test("a finding that had lasted before the window began is no breach of it", () => {
  assert.equal(throughTheWeek(entriesOn([-2, -1, 1], [-2, -1])).state, "passed");
});

test("a week with no update moving the release is never a pass: the check is handed to an agent", () => {
  const check = throughTheWeek([]);
  assert.deepEqual([check.state, check.runner], ["open", "agent"]);
});
