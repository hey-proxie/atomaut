// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- the record is made by the board's own fold, and read from a temporary state folder
/** HEY-33: `atomaut doctor` says the week of queued waits the board recorded. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { boardKeyPath } from "../../ticket-mode/remote-access/board-key.ts";
import { saveWaitDays, waitDaysPath } from "../../ticket-mode/wait-days/file.ts";
import { emptyWaitDays, heldWaits, recordDay, type WaitDays } from "../../ticket-mode/wait-days/record.ts";
import { at, holderAndWaiter } from "../../ticket-mode/wait-days/wait-days-fixture.ts";
import { readWaitDays, waitDayRows } from "./doctor-wait-days.ts";
import type { ReadOf } from "./doctor-wait-days.types.ts";
import type { Check } from "./rows/check-row.types.ts";

const WEEK = [10, 11, 12, 13, 14, 15, 16];

/** A record of the days of `dates`, with A11-229 waiting 2 h 5 min on merged #18 on the day `breachOn`, and a short wait on an open one on the others. */
function recordOf(dates: readonly number[], breachOn: number | null): WaitDays {
  let record = emptyWaitDays(at("15:30", dates[0]));
  for (const day of dates) {
    const queue = holderAndWaiter({ merged: day === breachOn, since: at(day === breachOn ? "13:25" : "15:00", day) });
    record = recordDay(record, heldWaits(queue, at("15:30", day)), at("15:30", day));
  }
  return record;
}

const rowsOf = (record: WaitDays): Check[] => waitDayRows({ kind: "read", record }, at("18:00"));
const named = (rows: readonly Check[], name: string): Check => rows.find((row) => row.name === name)!;

test("HEY-33: a week lists each of the 7 days with its longest wait, and marks the day a wait was over 2 hours on a merged pull request's files", () => {
  const rows = rowsOf(recordOf(WEEK, 13));
  assert.deepEqual(rows.map(({ name }) => name), [...WEEK.map((day) => `queued waits 2026-12-${day}`), "queued waits week"]);
  assert.equal(named(rows, "queued waits 2026-12-12").detail, "A11-229 waited 30 min on A11-232's files");
  const breach = named(rows, "queued waits 2026-12-13");
  assert.equal(breach.detail, "over 2 hours on a merged pull request's files: A11-229 waited 2 h 5 min on A11-232's files (#18, merged)");
  assert.deepEqual([breach.warning, breach.ok], [true, true]);
  const week = named(rows, "queued waits week");
  assert.equal(week.detail, "7 of 7 days: on 2026-12-13 A11-229 waited 2 h 5 min on A11-232's files (#18, merged)");
  assert.equal(week.warning, true);
});

test("HEY-33: seven clean days say so, and a day with no wait says none", () => {
  const rows = rowsOf(recordOf(WEEK, null));
  assert.deepEqual([named(rows, "queued waits week").detail, named(rows, "queued waits week").warning],
    ["7 of 7 days: no queued run waited more than 2 hours on a merged pull request's files", undefined]);
  const empty = waitDayRows({ kind: "read", record: { since: "2026-12-16", days: { "2026-12-16": { waits: {} } } } }, at("18:00"));
  assert.equal(named(empty, "queued waits 2026-12-16").detail, "no queued wait");
});

test("HEY-33: a short history states no pass or fail for the week, though a day of it breached", () => {
  const rows = rowsOf(recordOf([14, 15, 16], 15));
  const week = named(rows, "queued waits week");
  assert.deepEqual([week.detail, week.warning], ["3 of 7 days recorded; no pass or fail until 7", undefined]);
  assert.equal(rows.length, 4);
  assert.equal(named(rows, "queued waits 2026-12-15").warning, true);
});

test("HEY-33: a day before the last seven is not counted, and a missed day is not covered", () => {
  const rows = rowsOf(recordOf([9, 10, 11, 12, 14, 15, 16], null));
  assert.equal(named(rows, "queued waits week").detail, "6 of 7 days recorded; no pass or fail until 7");
});

test("HEY-33: the run doctor cannot find a record for says so, and one that cannot be read is a warning", () => {
  assert.deepEqual(waitDayRows({ kind: "none" }, at("18:00")).map(({ name, detail }) => [name, detail]), [["queued waits", "not recorded yet"]]);
  const [row] = waitDayRows({ kind: "unreadable", why: "x cannot be read" }, at("18:00"));
  assert.deepEqual([row.detail, row.warning, row.ok], ["x cannot be read", true, true]);
});

test("HEY-33: the real reader prints the record with no board key file, opening nothing but the record and calling nothing over HTTP", () => {
  const stateDirectory = temporaryDirectory("wait-days-doctor-");
  const host = join(temporaryDirectory("wait-days-host-"), "host.json");
  writeFileSync(host, JSON.stringify({ clones: { "nbl-ui-netbox": "/repos/x" }, stateDir: stateDirectory, tickets: {} }));
  saveWaitDays(waitDaysPath(stateDirectory), recordOf(WEEK, 13));
  assert.equal(existsSync(boardKeyPath(stateDirectory)), false);
  const opened: string[] = [];
  const fetched: unknown[] = [];
  const realFetch = globalThis.fetch;
  // eslint-disable-next-line unicorn/no-global-object-property-assignment -- the test swaps the global fetch to prove that nothing is fetched, and puts the real one back after
  globalThis.fetch = async (...request) => { fetched.push(request); throw new Error("no HTTP"); };
  const read = readRestoringFetch(realFetch, () => readWaitDays({ ATOMAUT_HOST: host }, (path) => { opened.push(path); return readFileSync(path, "utf8"); }));
  assert.deepEqual(opened, [waitDaysPath(stateDirectory)]);
  assert.deepEqual(fetched, []);
  const rows = waitDayRows(read, at("18:00"));
  assert.equal(named(rows, "queued waits week").warning, true);
});

/** What `read` answers, with `real` put back as `fetch` whatever it does. */
function readRestoringFetch<T>(real: typeof fetch, read: ReadOf<T>): T {
  try {
    return read();
  } finally {
    // eslint-disable-next-line unicorn/no-global-object-property-assignment -- puts back the real fetch that the read swapped out
    globalThis.fetch = real;
  }
}
