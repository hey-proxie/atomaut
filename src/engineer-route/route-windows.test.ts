import assert from "node:assert/strict";
import { test } from "node:test";
import { fallbackWindow, isWindowTooSmall, LARGE_ROW_FILES, LARGEST_ROW_FILES, recordWindowTooSmall, regionSize, routeEngineer, SMALL_ROW_FILES, windowOf, windowReadings, windowReportLines } from "../routes/engineer-route-program.ts";
import { AUTOCOMPACT_WINDOW_TOKENS, HAIKU_AUTOCOMPACT_WINDOW_TOKENS, LARGE_WINDOW_TOKENS, LARGEST_WINDOW_TOKENS } from "../worker-profile.ts";
import { JEV, ON, bodyOf, outcomeOf, reply, rig, rowOf } from "./engineer-route-fixture.ts";
import type { Given } from "./engineer-route-fixture.types.ts";

const WINDOW_ON = JSON.stringify({ "model-routing": true, "model-routing-window": true });
const files = (n: number): string[] => Array.from({ length: n }, (_, i) => `src/f${i}.ts`);
const sizedBy = (region: string[]) => fallbackWindow(bodyOf({ region })).tokens;

test("fallbackWindow, one case per cut-off: files under LARGE_ROW_FILES keep 200k, LARGE_ROW_FILES takes 400k, LARGEST_ROW_FILES takes 600k", () => {
  assert.equal(sizedBy(files(LARGE_ROW_FILES - 1)), AUTOCOMPACT_WINDOW_TOKENS);
  assert.equal(sizedBy(files(LARGE_ROW_FILES)), LARGE_WINDOW_TOKENS);
  assert.equal(sizedBy(files(LARGEST_ROW_FILES - 1)), LARGE_WINDOW_TOKENS);
  assert.equal(sizedBy(files(LARGEST_ROW_FILES)), LARGEST_WINDOW_TOKENS);
  assert.equal(sizedBy(["src/"]), AUTOCOMPACT_WINDOW_TOKENS, "one directory counts as four files, under the cut-off");
  assert.equal(sizedBy(["src/", "lib/"]), LARGE_WINDOW_TOKENS, "two directories count as eight");
});

test("fallbackWindow, one case per repository cut-off: one repository keeps its size, two take 400k, three take 600k, and a bare path is the first repository", () => {
  assert.equal(sizedBy(["atomaut:src/a.ts", "atomaut:src/b.ts"]), AUTOCOMPACT_WINDOW_TOKENS);
  assert.equal(sizedBy(["src/a.ts", "atomaut:src/b.ts"]), LARGE_WINDOW_TOKENS);
  assert.equal(sizedBy(["src/a.ts", "atomaut:src/b.ts", "nvda-worker:src/c.ts"]), LARGEST_WINDOW_TOKENS);
  assert.equal(regionSize(bodyOf({ region: ["src/a.ts", "atomaut:src/b.ts"] })).repositories, 2);
});

test("provider ABSENT: a large Region still gets its window, the route's profile carries it, and the outcome line says how it was sized", async () => {
  const rigged = rig();
  const largeBody = bodyOf({ region: files(LARGE_ROW_FILES) });
  const routed = await routeEngineer(rowOf({ body: largeBody }), rigged.deps);
  assert.deepEqual([routed.route, windowOf(routed), routed.profile?.autocompactWindow, routed.profile?.model], ["sonnet/high", LARGE_WINDOW_TOKENS, LARGE_WINDOW_TOKENS, "sonnet"]);
  assert.equal(outcomeOf(rigged), `route sonnet/high window 400k (the Region names files=${LARGE_ROW_FILES} repositories=1) via fallback (no triage provider is declared)`);
  const smallBody = bodyOf({ region: files(SMALL_ROW_FILES) });
  const medium = await routeEngineer(rowOf({ body: smallBody }), rig().deps);
  assert.deepEqual([medium.route, windowOf(medium)], ["sonnet/medium", AUTOCOMPACT_WINDOW_TOKENS], "the control: a small row keeps today's window");
  const ordinaryBody = bodyOf({ region: files(SMALL_ROW_FILES + 1) });
  const ordinaryRow = await routeEngineer(rowOf({ body: ordinaryBody }), rig().deps);
  assert.deepEqual([ordinaryRow.route, ordinaryRow.profile], ["sonnet/high", null], "and a sonnet/high row at the ordinary window is still no profile at all");
});

test("a provider answer moves the window ONLY at or over the floor, and only with its own switch on", async () => {
  const body = bodyOf({ region: files(LARGE_ROW_FILES) });
  const withSwitch = async (switches: string, given: Given) => routeEngineer(rowOf({ body }), rig({ triage: JEV, switches, body: reply({ mechanical: "no", debugging: "yes", ...given }) }).deps);
  const up = await withSwitch(WINDOW_ON, { subsystems: "yes" });
  assert.equal(windowOf(up), LARGEST_WINDOW_TOKENS, "subsystems answered yes at 0.95 raises 400k one rung");
  assert.match(up.windowWhy ?? "", /raised it from 400k/);
  const low = await withSwitch(WINDOW_ON, { subsystems: "yes", low: "subsystems" });
  assert.equal(windowOf(low), LARGE_WINDOW_TOKENS);
  assert.match(low.windowWhy ?? "", /kept it at 400k \(not given, so left out: subsystems: .*under the floor/);
  assert.equal(windowOf(await withSwitch(ON, { subsystems: "yes" })), LARGE_WINDOW_TOKENS);
  assert.equal(windowOf(await withSwitch(WINDOW_ON, { subsystems: "no", score: 3 })), LARGE_WINDOW_TOKENS);
  assert.equal(windowOf(await withSwitch(WINDOW_ON, { subsystems: "no", score: 2 })), AUTOCOMPACT_WINDOW_TOKENS);
  const small = await routeEngineer(rowOf(), rig({ triage: JEV, switches: WINDOW_ON, body: reply({ mechanical: "no", debugging: "yes", subsystems: "no", score: 1 }) }).deps);
  assert.equal(windowOf(small), AUTOCOMPACT_WINDOW_TOKENS, "a small row is never taken below today's window");
  const failed = rig({ triage: JEV, switches: WINDOW_ON });
  failed.deps.fetch = (async () => ({ ok: false, status: 422, json: async () => ({}) })) as unknown as typeof fetch;
  const fell = await routeEngineer(rowOf({ body }), failed.deps);
  assert.deepEqual([fell.via, windowOf(fell), fell.reason], ["fallback", LARGE_WINDOW_TOKENS, "the API answered HTTP 422"]);
});

test("a Haiku route is clamped to its ceiling whatever the Region's size or the provider says", async () => {
  const wide = bodyOf({ region: files(LARGEST_ROW_FILES) });
  const label = await routeEngineer(rowOf({ labels: ["tier:haiku"], body: wide }), rig({ triage: JEV, switches: WINDOW_ON }).deps);
  assert.deepEqual([label.route, windowOf(label)], ["haiku/high", HAIKU_AUTOCOMPACT_WINDOW_TOKENS]);
  assert.match(label.windowWhy ?? "", /held to the ceiling of claude-haiku-5-5/);
  const composed = await routeEngineer(rowOf({ body: wide }), rig({ triage: JEV, switches: WINDOW_ON, body: reply({}) }).deps);
  assert.deepEqual([composed.route, windowOf(composed)], ["haiku/high", HAIKU_AUTOCOMPACT_WINDOW_TOKENS]);
  const small = await routeEngineer(rowOf({ labels: ["tier:haiku"] }), rig().deps);
  assert.equal(small.windowWhy, undefined, "the control: a Haiku row at its own window has nothing to explain");
});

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

test("recordWindowTooSmall appends one outcome line beside the route's, which windowReadings then reads as the verdict", async () => {
  const rigged = rig();
  const largeBody = bodyOf({ region: files(LARGE_ROW_FILES) });
  await routeEngineer(rowOf({ number: 77, body: largeBody }), rigged.deps);
  recordWindowTooSmall(77, { window: "400k", compactions: 3 }, rigged.deps);
  assert.deepEqual(windowReadings(rigged.log()).map((x) => [x.row, x.windowK, x.tooSmall]), [[77, 400, true]]);
});
