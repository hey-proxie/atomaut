import assert from "node:assert/strict";
import { test } from "node:test";

import type { RowResult } from "../route-guard.types.ts";
import { firstPassByRoute, guardVerdicts } from "./first-pass-guard.ts";
import { formatRouteGuard } from "./reading-text.ts";
import { DAY, HOUR, merged, MIN_ROWS, NOW, outcome, provider, WINDOW } from "./route-guard.test.support.ts";
import { providerRoutedRows, routeShares, routeStartsIn } from "./route-starts.ts";


test("the starts by route: the provider's routes with shares, the fallback, refused and override starts apart, and the parts sum to the starts read", () => {
  const lines = [
    provider(1, "haiku/high"), provider(2, "sonnet/medium"), provider(3, "sonnet/medium"), provider(4, "sonnet/high"),
    outcome(5, "sonnet/medium", { via: "fallback" }), outcome(6, "sonnet/high", { via: "refused" }), outcome(7, "haiku/high", { via: "override" }),
    outcome(8, "opus/max", { via: "jev" }), outcome(9, "sonnet/high", { via: "magic" }),
  ];
  const reading = routeShares(lines, WINDOW);
  assert.equal(reading.starts, 9);
  assert.deepEqual(reading.provider, { "haiku/high": 1, "sonnet/medium": 2, "sonnet/high": 1 });
  assert.equal(reading.providerStarts, 4);
  assert.deepEqual(reading.apart, { fallback: 1, refused: 1, override: 1, unrecognised: 2 });
  assert.equal(reading.providerStarts + Object.values(reading.apart).reduce((a, b) => a + b, 0), reading.starts, "nothing read is dropped from the sum");
  assert.deepEqual(reading.shares, { "haiku/high": 0.25, "sonnet/medium": 0.5, "sonnet/high": 0.25 });
  assert.equal(Object.values(reading.shares ?? {}).reduce((a, b) => a + b, 0), 1);
});

test("a window holds the lines in it; a log line that is not a route is not a start; none decided by the provider is no share, not a zero", () => {
  const lines = [provider(1, "sonnet/high", NOW - 2 * DAY), provider(2, "sonnet/high", NOW - HOUR), provider(3, "sonnet/high", NOW + HOUR),
    { use: "model-routing", id: "row-2", outcome: "merged-first-pass", at: NOW }, { use: "model-routing", id: "row-2", outcome: "window too small: 3 compactions at 200k", at: NOW },
    { use: "wake-triage", id: "row-2", outcome: "route sonnet/high window 200k via jev", at: NOW }, "half a line", null];
  const reading = routeShares(lines, WINDOW);
  assert.equal(reading.starts, 1, "the old line, the future line, the verdicts, the other use and the junk are all out");
  assert.equal(reading.rows, 1);
  const none = routeShares([outcome(1, "sonnet/high", { via: "refused" })], WINDOW);
  assert.equal(none.shares, null);
  assert.equal(none.starts, 1);
});

test("a request line is not a start, and an outcome's window note, with or without its parenthesis, does not hide its route or its via", () => {
  const lines = [{ use: "model-routing", id: "row-4", answers: { score: {} }, at: NOW - 3 * HOUR },
    { use: "model-routing", id: "row-4", outcome: "route haiku/high window 100k (the Region names files=1 repositories=1; held to the ceiling of haiku) via jev (the provider's probabilities: ...)", at: NOW - 3 * HOUR + 5 },
    { use: "model-routing", id: "row-5", outcome: "route sonnet/high window 200k via fallback (the provider gave no answer)", at: NOW - 2 * HOUR },
    { use: "model-routing", id: "not-a-row", outcome: "route sonnet/high window 200k via jev", at: NOW }];
  assert.deepEqual(routeStartsIn(lines), [{ row: 4, at: NOW - 3 * HOUR + 5, route: "haiku/high", via: "jev" }, { row: 5, at: NOW - 2 * HOUR, route: "sonnet/high", via: "fallback" }]);
});

test("a row routed twice is one row under its LAST route, and a row whose last line is not the provider's is none of the provider's", () => {
  const lines = [provider(1, "sonnet/high", NOW - 5 * HOUR), provider(1, "sonnet/medium", NOW - HOUR), provider(2, "haiku/high", NOW - 4 * HOUR), outcome(2, "sonnet/high", { via: "fallback", at: NOW - HOUR }), provider(3, "sonnet/high")];
  const routed = providerRoutedRows(lines, WINDOW);
  assert.deepEqual(routed.map((start): [number, string] => [start.row, start.route]).toSorted((a, b) => a[0] - b[0]), [[1, "sonnet/medium"], [3, "sonnet/high"]]);
});

test("another tracker's row is a start of its own: counted in the starts, and never joined to the first tracker's row of the same number", () => {
  const keyed = (row: number, route: string, via = "jev") => ({ use: "model-routing", id: `row-agent-org-${row}`, outcome: `route ${route} window 200k via ${via} (a reason)`, at: NOW - HOUR });
  const lines = [provider(724, "sonnet/high"), keyed(724, "haiku/high"), keyed(725, "sonnet/medium"), keyed(726, "sonnet/high", "fallback")];
  assert.deepEqual(routeStartsIn([keyed(724, "haiku/high")]), [{ row: 724, tracker: "agent-org", at: NOW - HOUR, route: "haiku/high", via: "jev" }]);
  const reading = routeShares(lines, WINDOW);
  assert.equal(reading.starts, 4, "the three keyed lines are starts");
  assert.equal(reading.rows, 4, "agent-org#724 and the first tracker's #724 are two rows");
  assert.equal(reading.otherTracker, 3);
  assert.deepEqual(reading.provider, { "haiku/high": 1, "sonnet/medium": 1, "sonnet/high": 1 });
  assert.equal(reading.apart.fallback, 1);
  const routed = providerRoutedRows(lines, WINDOW);
  assert.equal(routed.length, 3, "a keyed row is not the first tracker's row of the same number, so neither takes the other's last route");
  const tiers = firstPassByRoute(routed, new Map<number, RowResult>([[724, merged(0)]]), 1);
  assert.deepEqual({ routed: tiers["sonnet/high"].routed, merged: tiers["sonnet/high"].merged, other: tiers["sonnet/high"].otherTracker }, { routed: 1, merged: 1, other: 0 });
  assert.deepEqual({ routed: tiers["haiku/high"].routed, merged: tiers["haiku/high"].merged, other: tiers["haiku/high"].otherTracker, open: tiers["haiku/high"].open }, { routed: 0, merged: 0, other: 1, open: 0 });
  assert.equal(tiers["sonnet/medium"].otherTracker, 1);
  const text = formatRouteGuard({ shares: reading, tiers, verdicts: guardVerdicts(tiers, MIN_ROWS), minRows: MIN_ROWS });
  assert.match(text, /4 route lines on 4 rows; 3 of the lines are another tracker's rows\./);
  assert.match(text, /haiku\/high: 0 routed, none merged.*; 1 of another tracker's rows not read/);
});
