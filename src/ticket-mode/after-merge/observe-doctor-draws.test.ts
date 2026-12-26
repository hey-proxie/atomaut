// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- pure readers over facts in memory
/** HEY-30: the board's window over the doctor's "page draws" row, as `drawRows` prints it. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { drawRows } from "../../install/doctor/doctor-draws.ts";
import type { StoredDraw } from "../page-reports/page-draws.types.ts";
import { doctorLineOf } from "./host-doctor.ts";
import { parseObserve, watchWindows, type ObserveFacts } from "./observe.ts";
import type { CheckRecord, ChecksFile } from "./checks.ts";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const BEGAN = Date.UTC(2026, 11, 16, 14, 0);

const theCheck = (file: ChecksFile) => file.checks["HEY-30#1"];

/** The file after the window was read every ten minutes from its start to its end, over `draws`. */
function throughTheHour(draws: readonly StoredDraw[]): ChecksFile {
  let file = drawsCheck();
  for (const tens of [1, 2, 3, 4, 5, 6]) file = watchWindows(file, factsAt(BEGAN + tens * 10 * MINUTE, draws), BEGAN + tens * 10 * MINUTE);
  return file;
}

/** The ticket's check as its plan writes it, its window begun as the change was installed. */
function drawsCheck(): ChecksFile {
  const spec = parseObserve('doctor here "page draws"', { pass: "absent", window: "1h" });
  assert.ok(typeof spec === "object", String(spec));
  const check: CheckRecord = { id: "HEY-30#1", key: "HEY-30", url: null, line: "a line", owner: null, runner: "board", listedAt: BEGAN, state: "open", observe: { spec, from: BEGAN, began: BEGAN } };
  return { checks: { [check.id]: check } };
}

/** The board's facts at `now`, its doctor printing the rows over the `draws` that had arrived by then. */
function factsAt(now: number, draws: readonly StoredDraw[]): ObserveFacts {
  const text = draws.filter((draw) => draw.at <= now).map((draw) => `${JSON.stringify(draw)}\n`).join("");
  const lines = drawRows(text, now, "/state/page-draws.jsonl").map(doctorLineOf);
  return { dependencyTickets: {}, queue: { entries: [] }, reviewOn: () => null, doctor: (host) => (host === "here" ? lines : null) };
}

const firstLoad = (ms: number, minute: number): StoredDraw => ({ page: "Plugins", kind: "first-load", ms, skeleton: true, at: BEGAN + minute * MINUTE });

test("HEY-30: an hour of draws within budget passes the check with no key, citing the slowest p95 and the window", () => {
  const check = theCheck(throughTheHour([firstLoad(700, 5), { page: "Runs", kind: "navigation", ms: 120, skeleton: false, at: BEGAN + 30 * MINUTE }]));
  assert.deepEqual([check.state, check.closedBy], ["passed", "board"]);
  assert.equal(check.result, "no here's doctor failing page draws from 2026-12-16 14:00 to 2026-12-16 15:00 (1 h window, read 6 times): slowest first load Plugins p95 700 ms, 1 first load and 1 navigation in the last hour, no navigation showed a skeleton");
});

test("HEY-30: a window in which no page reported is handed to an agent as not verified, and does not pass", () => {
  const check = theCheck(throughTheHour([]));
  assert.deepEqual([check.state, check.runner], ["open", "agent"]);
  assert.match(check.handedOff ?? "", /could not read/);
});

test("HEY-30: a draw over budget fails the check at the first read that shows it", () => {
  const check = theCheck(throughTheHour([firstLoad(1400, 25)]));
  assert.equal(check.state, "failed");
  assert.match(check.result ?? "", /Plugins first-load p95 1400 ms is over 1000 ms/);
});

test("HEY-30: a slow draw from before the window began is no breach of it", () => {
  const before = firstLoad(1400, -20);
  const beforeFacts = factsAt(BEGAN + 10 * MINUTE, [before]);
  const checkAfter = drawsCheck();
  assert.equal(theCheck(watchWindows(checkAfter, beforeFacts, BEGAN + 10 * MINUTE)).state, "open");
});

test("HEY-30: the window is the last hour when it closes, so reports from the whole of it are judged", () => {
  const hourFacts = factsAt(BEGAN + HOUR, [firstLoad(900, 1)]);
  const check = theCheck(watchWindows(drawsCheck(), hourFacts, BEGAN + HOUR));
  assert.equal(check.state, "passed");
});
