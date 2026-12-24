// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- pure rows over text in memory, and `diagnose` over fakes
/** HEY-30: doctor's "page draws" row over the last hour of the draw reports. */
import { test } from "node:test";
import assert from "node:assert/strict";
import type { PageDraw, StoredDraw } from "../../ticket-mode/page-reports/page-draws.ts";
import { drawRows } from "./doctor-draws.ts";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const NOW = Date.UTC(2026, 11, 16, 11, 0);
const PATH = "/state/tickets/page-draws.jsonl";

const first = (page: PageDraw["page"], ms: number, at = NOW - MINUTE): StoredDraw => ({ page, kind: "first-load", ms, skeleton: true, at });
const navigation = (page: PageDraw["page"], over: Partial<StoredDraw> = {}): StoredDraw => ({ page, kind: "navigation", ms: 200, skeleton: false, at: NOW - MINUTE, ...over });
const skeletal = (page: PageDraw["page"], at: number): StoredDraw => navigation(page, { skeleton: true, at });
const rowsOf = (draws: readonly StoredDraw[]) => drawRows(draws.map((draw) => `${JSON.stringify(draw)}\n`).join(""), NOW, PATH);
/** The one row over `draws`. */
const rowOf = (draws: readonly StoredDraw[]) => {
  const rows = rowsOf(draws);
  assert.equal(rows.length, 1);
  return rows[0];
};

test("HEY-30: within budget the row is ok, naming the slowest page, its p95 and up to three others", () => {
  const draws = [first("Plugins", 700), first("Settings, Machine", 520), first("Runs", 410), first("Tickets", 300), first("Lessons", 100), navigation("Plugins"), navigation("Runs")];
  assert.deepEqual(rowOf(draws), {
    name: "page draws",
    ok: true,
    detail: "slowest first load Plugins p95 700 ms (Settings, Machine 520 ms, Runs 410 ms, Tickets 300 ms), 5 first loads and 2 navigations in the last hour, no navigation showed a skeleton",
    fix: null,
  });
});

test("HEY-30: a first-load p95 of 1400 ms fails the row, naming the page and the time", () => {
  const row = rowOf([first("Plugins", 1400, NOW - 2 * MINUTE), first("Runs", 300)]);
  assert.deepEqual([row.ok, row.warning, row.detail, row.at], [false, undefined, "Plugins first-load p95 1400 ms is over 1000 ms", NOW - 2 * MINUTE]);
  assert.match(row.fix ?? "", /file a ticket naming the page/);
});

test("HEY-30: 1000 ms is within budget and 1001 ms is over it", () => {
  assert.equal(rowOf([first("Runs", 1000)]).ok, true);
  assert.equal(rowOf([first("Runs", 1001)]).ok, false);
});

test("HEY-30: the p95 is each page's own, by nearest rank: one slow load in twenty passes and two fail", () => {
  const fast = Array.from({ length: 18 }, () => first("Runs", 100));
  assert.equal(rowOf([...fast, first("Runs", 100), first("Runs", 5000)]).ok, true);
  assert.equal(rowOf([...fast, first("Runs", 5000), first("Runs", 5000)]).ok, false);
  assert.equal(rowOf([...fast, first("Runs", 100), first("Plugins", 5000)]).ok, false, "a slow page is not hidden by another's loads");
});

test("HEY-30: a navigation that showed a skeleton fails the row, naming the page, the navigation and the latest time", () => {
  const row = rowOf([first("Plugins", 700), skeletal("Settings, Machine", NOW - 30 * MINUTE), skeletal("Settings, Machine", Date.UTC(2026, 11, 16, 10, 42)), skeletal("Runs", NOW - 40 * MINUTE)]);
  assert.deepEqual([row.ok, row.detail, row.at], [false, "a navigation to Settings, Machine showed a skeleton at 10:42Z; a navigation to Runs showed a skeleton at 10:20Z", Date.UTC(2026, 11, 16, 10, 42)]);
});

test("HEY-30: every failure is a clause, the slowest page first, and the row's time is the latest report that failed it", () => {
  const row = rowOf([first("Runs", 1200, NOW - 10 * MINUTE), first("Plugins", 2400, NOW - 20 * MINUTE), first("Tickets", 300), skeletal("Runs", NOW - 30 * MINUTE)]);
  assert.equal(row.detail, "Plugins first-load p95 2400 ms is over 1000 ms; Runs first-load p95 1200 ms is over 1000 ms; a navigation to Runs showed a skeleton at 10:30Z");
  assert.equal(row.at, NOW - 10 * MINUTE, "not the quick Tickets load a minute ago");
});

test("HEY-30: a slow navigation with no skeleton does not fail the row, which judges navigations by their skeleton", () => {
  assert.equal(rowOf([navigation("Runs", { ms: 3000 })]).detail, "0 first loads and 1 navigation in the last hour, no navigation showed a skeleton");
});

test("HEY-30: only the hour before now counts", () => {
  assert.equal(rowOf([first("Runs", 100), first("Plugins", 5000, NOW - HOUR), first("Plugins", 5000, NOW + MINUTE)]).ok, true);
});

test("HEY-30: an hour with no report prints no page draws row, only a warning that says why, under a name the board's window does not match", () => {
  const empty = [rowsOf([]), rowsOf([first("Runs", 100, NOW - 2 * HOUR)]), drawRows(null, NOW, PATH)];
  for (const rows of empty) {
    assert.deepEqual(rows.map((row) => [row.name, row.ok, row.warning]), [["draw-report hour", true, true]]);
    assert.equal(rows[0].name.includes("page draws") || rows[0].name.includes("page reads"), false);
  }
  assert.equal(empty[0][0].detail, "no page reported a draw in the last hour, so page draws are not measured");
  assert.equal(empty[2][0].detail, `no draw record at ${PATH} yet`);
});
