// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- pure readers over facts in memory
/** HEY-28: the board's windows over the doctor's "event loop" and "page reads" rows, as `loopRows` prints them. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { loopRows } from "../../install/doctor/doctor-loop.ts";
import { doctorLineOf } from "./host-doctor.ts";
import { parseObserve, watchWindows, type ObserveFacts } from "./observe.ts";
import type { Minutes, RowPair, TimedRow } from "./observe-doctor-loop.types.ts";
import type { CheckRecord, ChecksFile } from "./checks.ts";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const BEGAN = Date.UTC(2026, 11, 16, 14, 0);
const END = BEGAN + HOUR;

const theCheck = (file: ChecksFile) => file.checks["HEY-28#1"];

/** How each minute of a test's record reads: its loop's p99, the runs live in it, and when the doctor's read of it began (at the time it is asked, unless said). */
/** The file after the window over `file`'s check was read every ten minutes from its start to its end, over minutes as `minutes` says. */
const throughTheHour = (minutes: Minutes = {}, file = eventLoopCheck()): ChecksFile => {
  let next = file;
  for (const tens of [1, 2, 3, 4, 5, 6]) next = watchWindows(next, factsAt(BEGAN + tens * 10 * MINUTE, minutes), BEGAN + tens * 10 * MINUTE);
  return next;
};

/** The ticket's check over the doctor's `row` as a plan writes it, its window begun as the change was installed. */
function eventLoopCheck(row = "event loop"): ChecksFile {
  const spec = parseObserve(`doctor here "${row}"`, { pass: "absent", window: "1h" });
  assert.ok(typeof spec === "object", String(spec));
  const check: CheckRecord = { id: "HEY-28#1", key: "HEY-28", url: null, line: "a line", owner: null, runner: "board", listedAt: BEGAN, state: "open", observe: { spec, from: BEGAN, began: BEGAN } };
  return { checks: { [check.id]: check } };
}

/** The board's facts at `now`, its doctor printing the rows of the minutes since {@link BEGAN}, each with the `p99Ms` and `live` runs given, read as at `readAt`. */
function factsAt(now: number, { p99Ms = () => 5, live = 1, readAt }: Minutes = {}): ObserveFacts {
  const minuteAt = (index: number) => `${JSON.stringify({ at: BEGAN + index * MINUTE, p99Ms: p99Ms(index), live, reads: { "/api/config": [30] } })}\n`;
  const text = Array.from({ length: Math.floor((now - BEGAN) / MINUTE) }, (_, index) => minuteAt(index + 1)).join("");
  const lines = loopRows(text, readAt ?? now, "/state/loop-minutes.jsonl").map(doctorLineOf);
  return { dependencyTickets: {}, queue: { entries: [] }, reviewOn: () => null, doctor: (host) => (host === "here" ? lines : null), ...(readAt === undefined ? {} : { doctorReadAt: readAt }) };
}

test("the board closes the check with no key, citing the worst p99 and the hour", () => {
  const check = theCheck(throughTheHour({ p99Ms: (minute) => (minute === 20 ? 42 : 5) }));
  assert.deepEqual([check.state, check.closedBy], ["passed", "board"]);
  assert.equal(check.result, "no here's doctor failing event loop from 2026-12-16 14:00 to 2026-12-16 15:00 (1 h window, read 6 times): worst request-thread p99 42 ms at 14:20Z, over 60 minutes with a run live in the last hour");
});

test("the page reads check passes the same way, citing the slowest route", () => {
  const check = theCheck(throughTheHour({}, eventLoopCheck("page reads")));
  assert.equal(check.state, "passed");
  assert.match(check.result ?? "", /1 h window, read 6 times\): slowest \/api\/config p99 30 ms, 60 reads in the last hour$/);
});

test("a slow live-run minute fails the check at the first read that shows it", () => {
  const check = theCheck(throughTheHour({ p99Ms: (minute) => (minute === 25 ? 130 : 5) }));
  assert.equal(check.state, "failed");
  assert.match(check.result ?? "", /p99 130 ms at 14:25Z/);
});

test("an hour with no run live is never a pass: the check is handed to an agent", () => {
  const check = theCheck(throughTheHour({ live: 0 }));
  assert.deepEqual([check.state, check.runner], ["open", "agent"]);
  assert.match(check.handedOff ?? "", /could not read/);
});

test("a doctor read that began before the window ended does not pass it: the board waits for the next, which can fail it", () => {
  const stale = factsAt(END + MINUTE, { readAt: END - 9 * MINUTE });
  const waiting = watchWindows(eventLoopCheck(), stale, END + MINUTE);
  assert.equal(theCheck(waiting).state, "open");
  const slowAtTheEnd = factsAt(END + 2 * MINUTE, { p99Ms: (minute) => (minute === 55 ? 150 : 5), readAt: END + 2 * MINUTE });
  assert.equal(theCheck(watchWindows(waiting, slowAtTheEnd, END + 2 * MINUTE)).state, "failed");
  const readAtEnd = factsAt(END + 2 * MINUTE, { readAt: END });
  assert.equal(theCheck(watchWindows(waiting, readAtEnd, END + 2 * MINUTE)).state, "passed", "a read begun as the window ended has seen all of it");
});


/**
 * The row's check is open with `quick` inside the window and failed with a 250 ms reading inside it, after `slow` before it.
 * @param row the doctor's row the check watches
 * @param rows the slow reading from before the window and the quick one inside it
 * @param now the time the window is read at, in milliseconds
 */
function assertRowLimits(row: string, rows: RowPair, now: number): void {
  const { slow, quick } = rows;
  const checkOfRow = eventLoopCheck(row);
  const quietly = factsAfter(slow, quick, now);
  assert.equal(theCheck(watchWindows(checkOfRow, quietly, now)).state, "open", row);
  const slower = factsAfter(slow, { p99Ms: 250, readMs: 250 }, now);
  assert.equal(theCheck(watchWindows(checkOfRow, slower, now)).state, "failed", row);
}

/** The facts at `now` of a record with one `minute` from before the window and one `inside` it, each with a run live. */
function factsAfter(minute: TimedRow, inside: TimedRow, now: number): ObserveFacts {
  const line = (at: number, { p99Ms, readMs }: TimedRow) => `${JSON.stringify({ at, p99Ms, live: 1, reads: { "/api/config": [readMs] } })}\n`;
  const lines = loopRows(line(BEGAN - 20 * MINUTE, minute) + line(BEGAN + 5 * MINUTE, inside), now, "/state/loop-minutes.jsonl").map(doctorLineOf);
  return { dependencyTickets: {}, queue: { entries: [] }, reviewOn: () => null, doctor: () => lines };
}

test("a slow minute or read from before the window began, still in the rows' hour, is no breach of it; one inside it is, however much slower the earlier one was", () => {
  const slow = { p99Ms: 900, readMs: 900 };
  const quick = { p99Ms: 5, readMs: 5 };
  const now = BEGAN + 10 * MINUTE;
  for (const row of ["event loop", "page reads"]) assertRowLimits(row, { slow, quick }, now);
});
