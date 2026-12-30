import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { temporaryDirectory } from "../lib/temporary-fixture.ts";
import { weekStart } from "./aggregate/tallies.ts";
import { ACTION, wakeCache } from "./reports/wake-cache.ts";
import { type TraceEvent } from "./store.ts";
import { isAggregate, isMap, isWakeCache, parseArguments, parseWeek } from "./trace.ts";
import { writeSwimlanes } from "./trace/row-report.ts";
import { parseAggregateArguments, parseMapArguments, parseWakeCacheArguments } from "./trace-arguments.ts";
import { at, block, linesPrintedBy, read, usage, wake } from "./trace-fixture.ts";

test("ARGS: the row is required and `--` is tolerated", () => {
  assert.equal(parseArguments(["--", "3406"]).number, 3406);
  assert.equal(parseArguments(["3406", "--json", "1"]).json, true);
  assert.throws(() => parseArguments(["--", "abc"]), /usage: trace/);
  assert.throws(() => parseArguments([]), /usage: trace/);
});

test("ARGS --html: the flag takes no value, needs --out, and leaves the other flags where they were (#3512)", () => {
  const given = parseArguments(["--", "3406", "--html", "--out", "/tmp/x.html", "--since", "2026-10-01T00:00:00Z"]);
  assert.deepEqual([given.number, given.html, given.out, given.since, given.json], [3406, true, "/tmp/x.html", Date.parse("2026-10-01T00:00:00Z"), false]);
  assert.equal(parseArguments(["--", "3406", "--out", "/tmp/x.html"]).html, false, "--out alone is not --html");
  assert.equal(parseArguments(["--", "3406", "--json", "1"]).html, false);
  assert.throws(() => parseArguments(["--", "3406", "--html"]), /--html needs --out <path>/);
  assert.deepEqual([parseArguments(["--", "3406", "--out", "/tmp/x.html", "--html"]).html, parseArguments(["--", "3406", "--out", "/tmp/x.html", "--html"]).out], [true, "/tmp/x.html"], "--html in either position is read the same");
});

test("--html writes the swimlane to the path, one file per row when a number names several, and prints where (#3512)", () => {
  const directory = temporaryDirectory("trace-swimlane-");
  const subject = (title: string) => ({ title, found: [{ id: "gh:a:filed", kind: "filed", source: "github", session: "github", at: at("2026-10-04T10:00:00Z"), row: 9001, pr: null, repo: null, cause: null, causeKey: null, wakeId: null, actor: "product-manager" } as TraceEvent] });
  const now = at("2026-10-04T12:00:00Z");
  const lines = linesPrintedBy("log", () => {
    writeSwimlanes({ out: join(directory, "one.html"), subjects: [subject("row #9001")], now, github: { calls: 2, read: 1, added: 1 } });
    writeSwimlanes({ out: join(directory, "many.html"), subjects: [subject("row #9001"), subject("row #9002")], now, github: { calls: 2, read: 1, added: 1 } });
  });
  assert.match(readFileSync(join(directory, "one.html"), "utf8"), /^<!doctype html>[\s\S]*<title>Swimlane row #9001<\/title>/);
  assert.match(readFileSync(join(directory, "many-row-9001.html"), "utf8"), /<h1>Swimlane: row #9001<\/h1>/);
  assert.match(readFileSync(join(directory, "many-row-9002.html"), "utf8"), /<h1>Swimlane: row #9002<\/h1>/);
  assert.equal(lines.length, 3);
  const oneHtml = join(directory, "one.html");
  assert.match(String(lines[0]), new RegExp(`^wrote ${RegExp.escape(oneHtml)}: the swimlane of row #9001, 1 events; GitHub: 2 REST calls`));
});

test("ARGS --aggregate: the flag takes no value, --since is rounded down to its Monday, and a bad time is refused", () => {
  assert.equal(isAggregate(["--", "--aggregate"]), true);
  assert.equal(isAggregate(["--", "3406"]), false);
  const parsed = parseAggregateArguments(["--", "--aggregate", "--since", "2026-09-24T13:00:00Z", "--store", "/s/events.ndjson", "--json", "1"]);
  assert.deepEqual(parsed, { since: at("2026-09-21T00:00:00Z"), store: "/s/events.ndjson", json: true, budget: 1500 });
  assert.equal(parseAggregateArguments(["--aggregate"]).since, weekStart(parseAggregateArguments(["--aggregate"]).since), "the default start is a Monday too");
  assert.ok(parseAggregateArguments(["--aggregate"]).since < Date.now(), "and it is in the past");
  assert.throws(() => parseAggregateArguments(["--aggregate", "--since", "last week"]), /--since must be an ISO time/);
  assert.equal(parseAggregateArguments(["--aggregate"]).budget, 1500, "the default spends a third of the hourly REST pool");
  assert.equal(parseAggregateArguments(["--aggregate", "--calls", "0"]).budget, 0);
  assert.throws(() => parseAggregateArguments(["--aggregate", "--calls", "many"]), /--calls must be a whole number/);
});

test("ARGS --map: the flag takes no value, --out is required, the three filters are carried, and --since is NOT rounded to a Monday", () => {
  const now = at("2026-10-05T12:00:00Z");
  assert.equal(isMap(["--", "--map", "--out", "/o.html"]), true);
  assert.equal(isMap(["--", "--aggregate"]), false);
  assert.equal(isMap(["--", "3406"]), false);
  assert.throws(() => parseMapArguments(["--", "--map"], now), /usage: trace -- --map --out <path>/);
  const parsed = parseMapArguments(["--", "--map", "--out", "/o.html", "--repo", "agent-org", "--week", "2026-W40", "--cause", "pr-review-blocked", "--since", "2026-09-28T13:00:00Z", "--store", "/s/events.ndjson"], now);
  assert.deepEqual(parsed, { since: at("2026-09-28T13:00:00Z"), store: "/s/events.ndjson", out: "/o.html", budget: 1500, filter: { repo: "agent-org", week: at("2026-09-28T00:00:00Z"), cause: "pr-review-blocked" } });
  assert.deepEqual(parseMapArguments(["--map", "--out", "/o.html"], now).filter, { repo: undefined, week: undefined, cause: undefined }, "no filter is every row");
  assert.equal(parseMapArguments(["--map", "--out", "/o.html"], now).since, weekStart(now) - 4 * 7 * 24 * 60 * 60 * 1000, "the default window starts where --aggregate's does");
  assert.equal(parseMapArguments(["--map", "--out", "/o.html", "--week", "2026-W40"], now).since, at("2026-09-28T00:00:00Z"), "--week alone reads from that week's Monday, not four weeks back");
  assert.throws(() => parseMapArguments(["--map", "--out", "/o.html", "--since", "last week"], now), /--since must be an ISO time/);
  assert.throws(() => parseMapArguments(["--map", "--out", "/o.html", "--calls", "many"], now), /--calls must be a whole number/);
});

test("ARGS --wake-cache: a window that starts at --since (not rounded) or a week back, and a store; no GitHub budget", () => {
  const now = at("2026-10-05T12:00:00Z");
  assert.equal(isWakeCache(["--", "--wake-cache"]), true);
  assert.equal(isWakeCache(["--", "--aggregate"]), false);
  assert.deepEqual(parseWakeCacheArguments(["--", "--wake-cache", "--since", "2026-10-01T13:00:00Z", "--until", "2026-10-04T15:00:00Z", "--store", "/s/events.ndjson", "--json", "1"], now), { since: at("2026-10-01T13:00:00Z"), until: at("2026-10-04T15:00:00Z"), store: "/s/events.ndjson", json: true });
  assert.equal(parseWakeCacheArguments(["--wake-cache"], now).until, now, "the window ends now unless --until says otherwise");
  assert.throws(() => parseWakeCacheArguments(["--wake-cache", "--until", "soon"], now), /--until must be an ISO time/);
  assert.equal(parseWakeCacheArguments(["--wake-cache"], now).since, now - 7 * 24 * 60 * 60 * 1000, "the default window is the last seven days");
  assert.throws(() => parseWakeCacheArguments(["--wake-cache", "--since", "last week"], now), /--since must be an ISO time/);
});

test("WAKE-CACHE reads what the ingest writes: a second transcript file for the same seat is a cleared window, the same file a kept one", () => {
  const first = [
    wake("2026-10-04T10:00:00.000Z", "ceo"), block({ timestamp: "2026-10-04T10:00:05.000Z", id: "msg_c1", model: "claude-sonnet-5-5", tokens: usage({ input: 2, output: 20, read: 23_711, write1h: 30_000 }) }),
    wake("2026-10-04T10:10:00.000Z", "ceo"), block({ timestamp: "2026-10-04T10:10:05.000Z", id: "msg_c2", model: "claude-sonnet-5-5", tokens: usage({ input: 2, output: 20, read: 60_000, write1h: 900 }) }),
  ].join("\n");
  const afterClear = [wake("2026-10-04T10:20:00.000Z", "ceo"), block({ timestamp: "2026-10-04T10:20:05.000Z", id: "msg_c3", model: "claude-sonnet-5-5", tokens: usage({ input: 2, output: 20, read: 23_711, write1h: 29_000 }) })].join("\n");
  const events = [...read(first, "/p/aaaa.jsonl").events, ...read(afterClear, "/p/bbbb.jsonl").events];
  const ceo = wakeCache({ events, window: { from: at("2026-10-04T00:00:00Z"), to: at("2026-10-05T00:00:00Z") } }).seats.find((seat) => seat.seat === "ceo");
  assert.ok(ceo);
  const by = (name: string) => {
    const entry = ceo.actions.find((action) => action.action === name);
    assert.ok(entry, `no ${name} action`);
    return entry;
  };
  assert.equal(by(ACTION.UNKNOWN).wakes, 1, "the seat's first wake has no previous turn");
  assert.equal(by(ACTION.KEPT).wakes, 1);
  assert.equal(by(ACTION.KEPT).write.p50, 900);
  assert.equal(by(ACTION.CLEARED).wakes, 1, "the second file begins at the /clear");
  assert.equal(by(ACTION.CLEARED).write.p50, 29_000);
});

test("ARGS --week: an ISO week, a bare week number of this year, or any day in the week; each is that week's Monday 00:00 UTC", () => {
  const now = at("2026-10-05T12:00:00Z");
  const monday = at("2026-09-28T00:00:00Z");
  assert.equal(parseWeek("2026-W40", now), monday);
  assert.equal(parseWeek("40", now), monday);
  assert.equal(parseWeek("2026-10-04", now), monday, "a Sunday is the last day of its week");
  assert.equal(parseWeek("2026-09-28T00:00:00Z", now), monday);
  assert.equal(parseWeek("2026-W01", now), at("2025-12-29T00:00:00Z"), "week 1 of 2026 starts in 2025");
  assert.equal(parseWeek("2025-W52", now), at("2025-12-22T00:00:00Z"));
  assert.throws(() => parseWeek("54", now), /not an ISO week/);
  assert.throws(() => parseWeek("0", now), /not an ISO week/);
  assert.throws(() => parseWeek("last week", now), /--week must be an ISO week/);
});
