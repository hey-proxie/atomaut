// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- PURE rows over text and a clock
/** HEY-28: the doctor's "event loop" and "page reads" rows, over the last hour of the instance's minute record. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { loopRows } from "./doctor-loop.ts";
import type { LoopMinute } from "../../ticket-mode/instance-health/loop-minutes.ts";

const MINUTE = 60_000;
const NOW = Date.UTC(2026, 11, 16, 15, 0);
const PATH = "/state/loop-minutes.jsonl";

/** A minute that ended `ago` minutes before {@link NOW}, quiet and with a run live unless `over` says otherwise. */
const minute = (ago: number, over: Partial<LoopMinute> = {}): LoopMinute => ({ at: NOW - ago * MINUTE, p99Ms: 5, live: 1, reads: {}, ...over });
const rowsOf = (...minutes: LoopMinute[]) => loopRows(minutes.map((each) => `${JSON.stringify(each)}\n`).join(""), NOW, PATH);
const row = (name: string, ...minutes: LoopMinute[]) => rowsOf(...minutes).find((each) => each.name === name);
const times = (ms: number, count: number): number[] => Array.from({ length: count }, () => ms);

test("doctor shows the event loop: an ok row naming the worst live-run p99 and its minute", () => {
  const found = row("event loop", minute(50, { p99Ms: 12 }), minute(40, { p99Ms: 42 }), minute(1));
  assert.deepEqual(found, { name: "event loop", ok: true, fix: null, detail: "worst request-thread p99 42 ms at 14:20Z, over 3 minutes with a run live in the last hour" });
});

test("a slow minute fails the row, naming its p99 and the minute; 100 ms is slow and 99.9 ms is not", () => {
  const found = row("event loop", minute(30, { p99Ms: 130 }), minute(1));
  assert.equal(found?.ok, false);
  assert.match(found?.detail ?? "", /p99 130 ms at 14:30Z/);
  assert.ok(found?.fix, "a failing row says what to do");
  assert.equal(row("event loop", minute(1, { p99Ms: 100 }))?.ok, false);
  assert.equal(row("event loop", minute(1, { p99Ms: 99.9 }))?.ok, true);
});

test("a minute with no run live does not fail the event loop row", () => {
  const found = row("event loop", minute(30, { p99Ms: 130, live: 0 }), minute(1, { p99Ms: 7 }));
  assert.equal(found?.ok, true);
  assert.match(found?.detail ?? "", /p99 7 ms at 14:59Z, over 1 minute with a run live/);
});

test("doctor shows the page reads: an ok row naming the slowest route and its p99", () => {
  const found = row("page reads", minute(2, { reads: { "/api/config": [10, 40], "/api/tickets": [90] } }), minute(1, { reads: { "/api/tickets": [20] } }));
  assert.deepEqual(found, { name: "page reads", ok: true, fix: null, detail: "slowest /api/tickets p99 90 ms (/api/config 40 ms), 4 reads in the last hour" });
});

test("a slow page read fails the row, naming the route and its p99; 200 ms is slow", () => {
  const found = row("page reads", minute(1, { reads: { "/api/config": [40], "/api/tickets": [260] } }));
  assert.equal(found?.ok, false);
  assert.match(found?.detail ?? "", /slowest \/api\/tickets p99 260 ms/);
  assert.equal(row("page reads", minute(1, { reads: { "/api/config": [200] } }))?.ok, false);
  assert.equal(row("page reads", minute(1, { reads: { "/api/config": [199.9] } }))?.ok, true);
});

test("a route's p99 is over every read of the hour, a minute with no run live included, not the worst of the minutes", () => {
  const found = row("page reads", minute(3, { reads: { "/api/queue": times(10, 199) } }), minute(2, { live: 0, reads: { "/api/queue": [900] } }));
  assert.match(found?.detail ?? "", /\/api\/queue p99 10 ms, 200 reads/, "one slow read in 200 is above the 99th percentile");
});

test("the page reads row names the slowest route and the three after it, however many there are", () => {
  const reads = Object.fromEntries([1, 2, 3, 4, 5, 6].map((ms) => [`/api/queue/NBF-${ms}`, [ms]]));
  assert.equal(row("page reads", minute(1, { reads }))?.detail, "slowest /api/queue/NBF-6 p99 6 ms (/api/queue/NBF-5 5 ms, /api/queue/NBF-4 4 ms, /api/queue/NBF-3 3 ms), 6 reads in the last hour");
});

test("HEY-42: a forced re-check, timed apart, is still counted with the route it reads, and fails the row from its minute", () => {
  const found = row("page reads", minute(30, { reads: { "/api/plugins?check": [300] } }), minute(1, { reads: { "/api/plugins": [10] } }));
  assert.equal(found?.detail, "slowest /api/plugins p99 300 ms, 2 reads in the last hour");
  assert.equal(found?.at, NOW - 30 * MINUTE);
});

/** A minute that ended `ago` minutes ago, with one search: `own` ms of it the board's and `waited` ms a wait on Linear. */
const search = (ago: number, own: number, waited: number): LoopMinute => minute(ago, { reads: { "/api/search": [own + waited] }, own: { "/api/search": [own] }, trackerWaits: { "/api/search": [waited] } });

test("HEY-402: the page reads row judges the board's own time, and gives the wait on Linear apart", () => {
  assert.deepEqual(row("page reads", search(1, 10, 4225)),
    { name: "page reads", ok: true, fix: null, detail: "slowest /api/search p99 10 ms, 1 read in the last hour; Linear was slow: /api/search waited p99 4225 ms" });
});

test("HEY-402: a wait under 1000 ms is said plainly, and 1000 ms is slow", () => {
  assert.match(row("page reads", search(1, 10, 999.9))?.detail ?? "", /; waited on Linear apart from that: \/api\/search p99 999\.9 ms$/);
  assert.match(row("page reads", search(1, 10, 1000))?.detail ?? "", /; Linear was slow: \/api\/search waited p99 1000 ms$/);
});

test("HEY-402: a minute written before the split is judged by its whole durations", () => {
  assert.equal(row("page reads", minute(1, { reads: { "/api/search": [4235] } }))?.ok, false);
});

test("HEY-402: a failing row's time is the minute whose own time was slow, not one that only waited", () => {
  const found = row("page reads", search(30, 300, 0), search(1, 10, 4225));
  assert.deepEqual([found?.ok, found?.at], [false, NOW - 30 * MINUTE]);
});

test("only the last hour counts", () => {
  const found = rowsOf(minute(60, { p99Ms: 500, reads: { "/api/config": [900] } }), minute(59, { p99Ms: 8, reads: { "/api/config": [3] } }));
  assert.deepEqual(found.map(({ name, ok }) => [name, ok]), [["event loop", true], ["page reads", true]]);
});

test("an hour with no run live prints neither row, only why, as a warning whose name holds neither of theirs", () => {
  const found = rowsOf(minute(1, { live: 0, p99Ms: 500, reads: { "/api/config": [900] } }));
  assert.deepEqual(found.map(({ name, ok, warning, detail }) => [name, ok, warning, detail]),
    [["live-run hour", true, true, "no run was live in the last hour, so the event loop and page reads are not measured"]]);
});

test("live minutes with no page read print the event loop and say the page reads are not measured", () => {
  const found = rowsOf(minute(1));
  assert.deepEqual(found.map(({ name, warning }) => [name, warning ?? false]), [["event loop", false], ["live-run hour", true]]);
  assert.equal(found[1].detail, "no page read in the last hour, so page reads are not measured");
});

test("no file says where it was looked for", () => {
  assert.deepEqual(loopRows(null, NOW, PATH).map(({ name, detail }) => [name, detail]), [["live-run hour", `no minute record at ${PATH} yet`]]);
});

test("a line cut short or not a minute is skipped", () => {
  const text = `{"at":${NOW},"p99Ms":\n[1,2]\nnull\n{"at":${NOW},"p99Ms":500,"live":1,"reads":{"/api/config":"slow"}}\n${JSON.stringify(minute(1, { p99Ms: 9 }))}\n`;
  assert.match(loopRows(text, NOW, PATH)[0].detail, /p99 9 ms at 14:59Z, over 1 minute /);
});
