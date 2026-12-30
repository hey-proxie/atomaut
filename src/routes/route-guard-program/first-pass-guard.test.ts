import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { FAILURE_LEDGER_FILE, parseFailureLedger, recordFailures } from "../../failures/failure-ledger.ts";
import type { RowResult } from "../route-guard.types.ts";
import { firstPassByRoute, guardEvents, guardVerdicts,ROUTE_FIRST_PASS_GAP, ROUTE_FIRST_PASS_GAP_POINTS } from "./first-pass-guard.ts";
import { DAY, fresh, merged, MIN_ROWS, NOW, reading, tierRows } from "./route-guard.test.support.ts";

const verdictOf = (tiers: ReturnType<typeof reading>, route: string) => guardVerdicts(tiers, MIN_ROWS).find((v) => v.route === route);

test("a lower tier 6 points under Sonnet/high's files one incident, and 4 points under files none", () => {
  const over = guardVerdicts(reading([tierRows("sonnet/high", 1, { rowCount: 50, firstPass: 50 }), tierRows("sonnet/medium", 100, { rowCount: 50, firstPass: 47 })]), MIN_ROWS);
  const events = guardEvents(over);
  assert.equal(events.length, 1, "6 points under: one incident");
  assert.equal(events[0].classKey, ROUTE_FIRST_PASS_GAP);
  assert.match(events[0].ref, /^sonnet\/medium /);
  const under = guardVerdicts(reading([tierRows("sonnet/high", 1, { rowCount: 50, firstPass: 50 }), tierRows("sonnet/medium", 100, { rowCount: 50, firstPass: 48 })]), MIN_ROWS);
  assert.deepEqual(guardEvents(under), [], "4 points under: none");
  const sixPoints = over.find((v) => v.route === "sonnet/medium");
  assert.ok(sixPoints?.state === "breach" && Math.round(sixPoints.gapPoints) === 6, JSON.stringify(sixPoints));
});

test("exactly 5 points under is not MORE than 5, and 5 points the other side of it is, on rates a float would get wrong", () => {
  const exact = reading([tierRows("sonnet/high", 1, { rowCount: 20, firstPass: 20 }), tierRows("haiku/high", 100, { rowCount: 20, firstPass: 19 })]);
  assert.equal(ROUTE_FIRST_PASS_GAP_POINTS, 5);
  assert.equal(verdictOf(exact, "haiku/high")?.state, "ok");
  assert.ok((1 - 19 / 20) * 100 > ROUTE_FIRST_PASS_GAP_POINTS, "positive control: the float form of the same gap IS over 5, so the integer comparison is what held");
  const past = reading([tierRows("sonnet/high", 1, { rowCount: 20, firstPass: 20 }), tierRows("haiku/high", 100, { rowCount: 20, firstPass: 18 })]);
  assert.equal(verdictOf(past, "haiku/high")?.state, "breach");
});

test("a tier under the floor of merged rows is not readable and files none, whatever its rate; so is a baseline under it", () => {
  const few = reading([tierRows("sonnet/high", 1, { rowCount: 50, firstPass: 50 }), tierRows("haiku/high", 100, { rowCount: MIN_ROWS - 1, firstPass: 0 })]);
  const haiku = verdictOf(few, "haiku/high");
  assert.ok(haiku?.state === "not-readable" && /7 merged rows, under 8/.test(haiku.why), JSON.stringify(haiku));
  assert.deepEqual(guardEvents(guardVerdicts(few, MIN_ROWS)), []);
  const atFloor = reading([tierRows("sonnet/high", 1, { rowCount: 50, firstPass: 50 }), tierRows("haiku/high", 100, { rowCount: MIN_ROWS, firstPass: 0 })]);
  assert.equal(verdictOf(atFloor, "haiku/high")?.state, "breach");
  const noBaseline = reading([tierRows("sonnet/high", 1, { rowCount: MIN_ROWS - 1, firstPass: MIN_ROWS - 1 }), tierRows("sonnet/medium", 100, { rowCount: 20, firstPass: 0 })]);
  const medium = verdictOf(noBaseline, "sonnet/medium");
  assert.ok(medium?.state === "not-readable" && /baseline/.test(medium.why), JSON.stringify(medium));
  assert.deepEqual(guardEvents(guardVerdicts(noBaseline, MIN_ROWS)), []);
});

test("a tier ahead of Sonnet/high's is ok, and Sonnet/high is never a tier the guard files against", () => {
  const ahead = reading([tierRows("sonnet/high", 1, { rowCount: 20, firstPass: 10 }), tierRows("sonnet/medium", 100, { rowCount: 20, firstPass: 20 }), tierRows("haiku/high", 200, { rowCount: 20, firstPass: 10 })]);
  const verdicts = guardVerdicts(ahead, MIN_ROWS);
  assert.deepEqual(verdicts.map((v) => [v.route, v.state]), [["haiku/high", "ok"], ["sonnet/medium", "ok"]]);
  assert.deepEqual(guardEvents(verdicts), []);
});

test("an open row, an unmerged close and an unresolved close are counted apart and none is a merged row", () => {
  const starts = [11, 12, 13, 14, 15].map((row) => ({ row, at: NOW, route: "sonnet/medium", via: "jev" }));
  const results = new Map<number, RowResult>([[11, merged(0)], [12, merged(2)], [13, { merged: false, rejections: 0 }], [14, { merged: false, rejections: 0, unresolved: true }]]);
  const tier = firstPassByRoute(starts, results, 2)["sonnet/medium"];
  assert.deepEqual({ ...tier }, { route: "sonnet/medium", routed: 5, otherTracker: 0, merged: 2, firstPass: 1, closedUnmerged: 1, unresolved: 1, open: 1, readable: true });
});

test("two tiers in breach file two incidents, each naming its tier; a second day's reading files none, and the ledger holds one line each", () => {
  const verdicts = guardVerdicts(reading([tierRows("sonnet/high", 1, { rowCount: 50, firstPass: 50 }), tierRows("sonnet/medium", 100, { rowCount: 50, firstPass: 40 }), tierRows("haiku/high", 200, { rowCount: 50, firstPass: 30 })]), MIN_ROWS);
  const logPath = fresh("failure-ledger");
  const first = recordFailures({ logPath, events: guardEvents(verdicts), now: NOW, report: () => {} });
  assert.deepEqual([first.appended, first.skipped], [2, 0]);
  const second = recordFailures({ logPath, events: guardEvents(verdicts), now: NOW + DAY, report: () => {} });
  assert.deepEqual([second.appended, second.skipped], [0, 2], "the same breach a day later is not a second incident");
  const entries = parseFailureLedger(readFileSync(logPath, "utf8"));
  assert.equal(entries.length, 2);
  assert.ok(entries.every((entry) => entry.classKey === ROUTE_FIRST_PASS_GAP));
  assert.deepEqual(entries.map((entry) => entry.ref.split(" ", 1)[0]).toSorted((a, b) => Number(a > b) - Number(a < b)), ["haiku/high", "sonnet/medium"]);
  assert.ok(FAILURE_LEDGER_FILE.length > 0);
});

test("an incident's ref names the tier and the line it is over, with no tab or newline", () => {
  const verdicts = guardVerdicts(reading([tierRows("sonnet/high", 1, { rowCount: 50, firstPass: 50 }), tierRows("sonnet/medium", 100, { rowCount: 50, firstPass: 40 })]), MIN_ROWS);
  const { ref } = guardEvents(verdicts)[0];
  assert.match(ref, /^sonnet\/medium first-pass merge over 5 points under sonnet\/high$/);
  assert.ok(!/[\t\r\n]/.test(ref), "a ledger ref carries no tab or newline");
});
