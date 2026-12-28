import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { temporaryDirectory } from "../lib/temporary-fixture.ts";
import { isWindowTooSmall, recordWindowTooSmall, windowReadings, windowReportLines } from "../routes/engineer-route-program.ts";

test("windowReadings and windowReportLines: the last route line per row, its verdict and outcome, grouped by route and window against the store's compactions", () => {
  const at = 1;
  const line = (id: string, outcome: string) => ({ use: "model-routing", id, outcome, at });
  const lines = [line("row-1", "route sonnet/high window 200k via fallback (x)"), line("row-1", "route sonnet/high window 400k (the Region names files=9 repositories=1) via jev (y)"),
    line("row-2", "route sonnet/high window 400k via jev (y)"), line("row-2", "merged-first-pass"), line("row-3", "route haiku/high window 130k via override (tier:haiku)"),
    line("row-3", "window too small: 3 compactions at 130k"), { use: "wake-triage", id: "row-9", outcome: "route sonnet/high window 200k via jev (z)", at }, { garbage: true }];
  const readings = windowReadings(lines);
  assert.deepEqual(readings.map((r) => [r.row, r.route, r.windowK, r.outcome, r.tooSmall]),
    [[1, "sonnet/high", 400, null, false], [2, "sonnet/high", 400, "merged-first-pass", false], [3, "haiku/high", 130, null, true]]);
  const facts = new Map([[1, { compactions: 3, costUsd: 4 }], [2, { compactions: 0, costUsd: 1.5 }]]);
  assert.deepEqual(windowReportLines(readings, facts), [
    "haiku/high window 130k: 1 rows (0 in the store), compactions 0 (most in one row 0), cost $0.00, too small 1, outcomes no outcome recorded 1",
    "sonnet/high window 400k: 2 rows (2 in the store), compactions 3 (most in one row 3), cost $5.50, too small 1, outcomes no outcome recorded 1, merged-first-pass 1"]);
  assert.deepEqual([isWindowTooSmall({ compactions: 2, costUsd: 0 }), isWindowTooSmall({ compactions: 3, costUsd: 0 }), isWindowTooSmall(undefined)], [false, true, false]);
});

test("recordWindowTooSmall appends one outcome line beside the route's, which windowReadings then reads as the verdict", () => {
  const logPath = join(temporaryDirectory("route-windows-"), "decisions");
  recordWindowTooSmall(77, { window: "400k", compactions: 3 }, { logPath });
  const recorded = readFileSync(logPath, "utf8").trim().split("\n").map((line) => JSON.parse(line) as unknown);
  const routed = { use: "model-routing", id: "row-77", outcome: "route sonnet/high window 400k (the Region names files=9 repositories=1) via fallback (x)", at: 1 };
  assert.deepEqual(windowReadings([routed, ...recorded]).map((x) => [x.row, x.windowK, x.tooSmall]), [[77, 400, true]]);
});
