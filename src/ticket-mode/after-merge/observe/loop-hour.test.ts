/** HEY-42: the verdict of one hour of the board's event loop and the sidebar pages' reads. */
import assert from "node:assert/strict";
import { test } from "node:test";

import type { LoopMinute } from "../../instance-health/loop-minute.types.ts";
import { loopHourVerdict, verdictEvidence, verdictLines } from "./loop-hour.ts";
import type { LoopHourVerdict } from "./loop-hour.types.ts";
import { hourOf, MINUTE, NOW, PAGES, readAt } from "./loop-hour-fixture.ts";

const judge = (shape: Parameters<typeof hourOf>[0] = {}, now = NOW): LoopHourVerdict => loopHourVerdict(hourOf(shape), now);

/** A minute shape in which the board's hour figure read `ms` in the line that ended `at` minutes ago. */
const figureAt = (at: number, ms: number | null) => (ago: number, line: LoopMinute): LoopMinute => (ago === at ? { ...line, boardHourP99Ms: ms } : line);

const slowestOf = (verdict: LoopHourVerdict, page: string) => verdict.pages.find((reading) => reading.page === page)?.slowest;

test("an hour under 100 ms with live runs passes the p99 half, quoting the highest reading and the hour", () => {
  const verdict = judge({ minute: figureAt(35, 62) });
  assert.deepEqual(verdict.loop, { result: "passed", words: "highest 1-hour event-loop p99 62 ms at 14:04Z" });
  assert.deepEqual([verdict.result, verdict.from, verdict.to], ["passed", NOW - 60 * MINUTE, NOW]);
  assert.match(verdictEvidence(verdict), /^13:40Z to 14:40Z; loop passed: highest 1-hour event-loop p99 62 ms at 14:04Z;/);
});

test("a p99 of 100 ms or more fails the p99 half, quoting the reading and its time", () => {
  const verdict = judge({ minute: figureAt(20, 140) });
  assert.deepEqual(verdict.loop, { result: "failed", words: "highest 1-hour event-loop p99 140 ms at 14:19Z" });
  assert.equal(verdict.result, "failed");
  assert.equal(judge({ minute: figureAt(20, 100) }).loop.result, "failed", "100 ms is not under 100 ms");
  assert.equal(judge({ minute: figureAt(20, 99.9) }).loop.result, "passed");
});

test("an hour with 12 minutes with no run live is not decided, never a pass", () => {
  const verdict = judge({ minute: (ago, line) => (ago >= 10 && ago < 22 ? { ...line, live: 0 } : line) });
  assert.deepEqual([verdict.result, verdict.why, verdict.loop.result, verdict.navigation.result], ["undecided", "no live run for 12 minutes", "undecided", "undecided"]);
});

const slow = (ago: number, line: LoopMinute): LoopMinute => figureAt(3, 140)(ago, readAt(5, "/api/outcomes", 900)(ago, line));
const without = (...paths: string[]) => (_ago: number, line: LoopMinute): LoopMinute => ({ ...line, reads: Object.fromEntries(Object.entries(line.reads).filter(([path]) => !paths.includes(path))) });

test("a gap outranks a fail: a slow page and a slow loop inside an hour with one are not decided", () => {
  assert.equal(judge({ minute: slow }).result, "failed", "the same readings fail an hour without a gap");
  const verdict = judge({ minute: (ago, line) => (ago >= 10 && ago < 22 ? { ...line, live: 0 } : slow(ago, line)) });
  assert.deepEqual([verdict.result, verdict.why, verdict.loop.result, verdict.navigation.result], ["undecided", "no live run for 12 minutes", "undecided", "undecided"]);
});

test("a minute with no line counts as one with no run live, in the middle of the hour or at its end", () => {
  assert.equal(judge({ minute: (ago, line) => (ago >= 10 && ago < 22 ? null : line) }).why, "no live run for 12 minutes");
  assert.equal(judge({ end: NOW - 5 * MINUTE }).why, "no live run for 5 minutes", "the instance wrote nothing for five minutes");
  assert.equal(loopHourVerdict({ minutes: [], draws: [] }, NOW).why, "no live run for 60 minutes");
});

test("a timer a little over a minute, and a newest minute not yet overdue, are no gap", () => {
  for (const age of [0, 30_000, 59_999, 89_000]) assert.equal(judge({}, NOW + age).result, "passed", `${age} ms after the newest minute`);
  assert.equal(judge({}, NOW + 90_000).why, "no live run for 1 minute");
});

test("a minute that lacks the board's hour figure leaves the p99 half undecided", () => {
  const verdict = judge({ minute: (ago, line) => (ago < 3 ? { ...line, boardHourP99Ms: null } : line) });
  assert.deepEqual([verdict.result, verdict.why], ["undecided", "the board's hour figure was not recorded for 3 minutes"]);
  assert.equal(verdict.navigation.result, "passed");
});

test("every sidebar page's slowest read under 200 ms passes the navigation half, which lists each page with it", () => {
  const verdict = judge({ minute: readAt(5, "/api/interventions", 140) });
  assert.deepEqual([verdict.navigation.result, verdict.result], ["passed", "passed"]);
  assert.deepEqual(slowestOf(verdict, "Runs"), { path: "/api/interventions", p99Ms: 140 });
  assert.match(verdictEvidence(verdict), /page p99 ms: Tickets 10, Runs 140, Outcomes 10, Lessons 10, Models 10, Workers 10, Machine 10, Plugins 10$/);
});

test("a slow page fails the navigation half and is named with its read and figure", () => {
  const verdict = judge({ minute: readAt(5, "/api/plugins", 1800) });
  assert.deepEqual(verdict.navigation, { result: "failed", words: "Settings, Models /api/plugins p99 1.8 s, Settings, Workers /api/plugins p99 1.8 s, Settings, Machine /api/plugins p99 1.8 s, Plugins /api/plugins p99 1.8 s" });
  assert.equal(verdict.result, "failed");
  assert.match(verdictEvidence(verdict), /navigation failed: .*Plugins \/api\/plugins p99 1\.8 s; loop passed/);
});

test("a forced re-check of the plugins, timed apart, is no page's read", () => {
  assert.equal(judge({ minute: readAt(5, "/api/plugins?check", 1800) }).navigation.result, "passed");
});

test("HEY-636: the scorecard's read waits on the code host, so a slow one does not fail the page it is on", () => {
  const verdict = judge({ minute: readAt(5, "/api/retro", 15_000) });
  assert.deepEqual([verdict.navigation.result, slowestOf(verdict, "Outcomes")?.p99Ms], ["passed", 10]);
});

test("200 ms is not under 200 ms", () => {
  assert.equal(judge({ minute: readAt(5, "/api/outcomes", 200) }).navigation.result, "failed");
  assert.equal(judge({ minute: readAt(5, "/api/outcomes", 199.9) }).navigation.result, "passed");
});

test("a page nobody opened is unmeasured, though pages that were opened send its reads too", () => {
  const verdict = judge({ opened: PAGES.filter((page) => page !== "Settings, Machine") });
  assert.deepEqual(slowestOf(verdict, "Settings, Machine"), null);
  assert.deepEqual(verdict.navigation, { result: "undecided", words: "unmeasured: Machine" });
  assert.deepEqual([verdict.result, verdict.why], ["undecided", "unmeasured: Machine"]);
});

test("a page whose draw is older than the hour is unmeasured, and so is one with a draw and no timed read", () => {
  const readings = hourOf();
  const old = loopHourVerdict({ ...readings, draws: readings.draws.map((draw) => ({ ...draw, at: NOW - 61 * MINUTE })) }, NOW);
  assert.deepEqual(old.pages.map(({ slowest }) => slowest), PAGES.map(() => null));
  const silent = judge({ minute: (_ago, line) => ({ ...line, reads: {} }) });
  assert.equal(silent.navigation.result, "undecided");
});

test("a page drawn with only the shell's reads timed is unmeasured; any one of its own reads measures it, and Tickets has none of its own", () => {
  assert.deepEqual(judge({ minute: without("/api/outcomes") }).navigation, { result: "undecided", words: "unmeasured: Outcomes" });
  assert.equal(judge({ minute: without("/api/flakes", "/api/ci-weeks", "/api/pick") }).navigation.result, "passed");
});

test("a failed half fails the check, whatever the other half could not decide: a slow page over an unopened one, a slow loop over both", () => {
  const slow = judge({ opened: ["Outcomes"], minute: readAt(5, "/api/outcomes", 900) });
  assert.deepEqual([slow.result, slow.navigation.words], ["failed", "Outcomes /api/outcomes p99 900 ms"]);
  const loop = judge({ opened: [], minute: figureAt(3, 140) });
  assert.deepEqual([loop.result, loop.loop.result, loop.navigation.result], ["failed", "failed", "undecided"]);
});

test("a read the request thread forwarded to the board thread is judged with the ones it answered", () => {
  const verdict = judge({ minute: (ago, line) => (ago === 5 ? { ...line, forwarded: { "/api/lessons": [500] } } : line) });
  assert.deepEqual(slowestOf(verdict, "Lessons"), { path: "/api/lessons", p99Ms: 500 });
});

test("the verdict in full says each half and each page", () => {
  const lines = verdictLines(judge({ opened: ["Tickets"] }));
  assert.deepEqual(lines.slice(0, 7), [
    "verdict: not decided (unmeasured: Runs, Outcomes, Lessons, Models, Workers, Machine, Plugins)",
    "hour: 13:40Z to 14:40Z",
    "loop half passed: highest 1-hour event-loop p99 30 ms at 14:40Z",
    "navigation half not decided: unmeasured: Runs, Outcomes, Lessons, Models, Workers, Machine, Plugins",
    "  Tickets: /api/config p99 10 ms",
    "  Runs: unmeasured",
    "  Outcomes: unmeasured",
  ]);
});
