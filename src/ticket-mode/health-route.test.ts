/**
 * Call `childProcess.spawnSync` through the module object, since the wrappers are put on it and a named import keeps the original.
 * The `startHealth` case runs in a process of its own, because `startHealth` puts its ledger on the process's `node:child_process` once.
 */
import assert from "node:assert/strict";
import childProcess from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { dirname, join } from "node:path";
import { test } from "node:test";

import { present } from "../lib/present.ts";
import { temporaryDirectory } from "../lib/temporary-fixture.ts";
import type { GithubCallCounts } from "../plugins/contracts/call-counts.types.ts";
import { createFakeCodeHost } from "../plugins/fakes/code-host.ts";
import { createFakeTracker } from "../plugins/fakes/tracker.ts";
import { figuresOf, snapshotOf } from "./board-thread.ts";
import { HEALTH_SITES, healthView, isHoldWatcherOn, memoOver, requestHealthView, startRequestHealth } from "./health-route.ts";
import type { HealthSource, HealthView } from "./health-route.types.ts";
import type { BlockingSite } from "./instance-health/blocking-ledger.types.ts";
import { measuredOver } from "./instance-health/health-fixture.ts";
import type { LoopReading } from "./instance-health/loop-delay.types.ts";
import { cachedWatchdogView, emptyRecord, VIEW_CACHE_MS, withRestart, writeRecord } from "./instance-health/watchdog-record.ts";
import { createBoard } from "./server.ts";
import { intervalMs } from "./server/serving/timers.ts";
import { parseTicketSettings } from "./settings/settings-parse.ts";

const READING: LoopReading = { p50Ms: 1.5, p99Ms: 2013, maxMs: 2020, windowMs: 60_000, sinceStartMaxMs: 6680, at: 1_761_400_000_000 };

const SITES: BlockingSite[] = Array.from({ length: 12 }, (_, made) => ({ site: `plugins/github/pulls/pull-feedback.ts:${made + 1}`, program: "gh", count: 1, totalMs: 100 - made, maxMs: 100 - made }));

const GH_CALLS: GithubCallCounts = { since: "2026-10-28T00:00:00.000Z", total: 41, perMinute: 7, notModified: 5, byKind: { graphql: 12, rest: 25, cli: 4 },
  currentSweep: { at: "2026-10-28T00:10:30.000Z", calls: 3 }, lastSweep: { at: "2026-10-28T00:10:00.000Z", calls: 4 } };

test("the health view is the loop's reading as board's, and the ten sites that held it the longest", () => {
  const asked: number[] = [];
  const hour = { p50Ms: 1, p99Ms: 90, maxMs: 2020, windowMs: 3_600_000 };
  const calls = { linear: { calls: 200, failures: 3, failuresPer100: 1.5 }, github: { calls: 0, failures: 0, failuresPer100: 0 }, herdr: { calls: 0, failures: 0, failuresPer100: 0 } };
  const view = healthView({ read: () => READING, readHour: () => hour }, { worst: (count) => { asked.push(count); return SITES.slice(0, count); } }, { sources: { holds: { total: () => 12 }, calls: { figures: () => calls } } });
  assert.deepEqual(asked, [HEALTH_SITES]);
  assert.equal(HEALTH_SITES, 10);
  assert.deepEqual(view, { loop: { board: READING }, blocking: SITES.slice(0, 10), measured: { loop: READING, hour, holds: 12, calls }, githubCalls: null });
  assert.deepEqual(healthView({ read: () => READING, readHour: () => hour }, { worst: () => [] }, { sources: { holds: { total: () => 0 }, calls: { figures: () => calls } }, githubCalls: () => GH_CALLS }).githubCalls, GH_CALLS, "the code host's count of its calls to GitHub is in the view (A11-365)");
});

/** A board over a throwaway state folder, with `health` when one is given. */
function boardWith(health?: HealthSource) {
  const directory = temporaryDirectory("ticket-health-");
  const settings = parseTicketSettings({ clones: { "nbl-ui-netbox": "/r/netbox" }, stateDir: directory });
  const pool = { tick: async () => {}, reviewNewHeads: () => {}, stopWriterRun: () => {}, stop: () => {}, close: async () => {}, dismiss: async () => {}, remove: async () => {}, reconcile: async () => {}, ensureSession: async () => {}, refreshTracker: async () => {}, watchFeedback: () => {}, releaseReviewers: () => {}, retargetStacked: () => {}, rebaseStacked: async () => {}, applyEdit: async () => {}, discardEdit: () => {}, respond: async () => {} };
  return createBoard({ settings, source: createFakeTracker([]), codeHost: createFakeCodeHost(), key: "a".repeat(48), queuePath: join(directory, "queue.json"), choicePath: join(directory, "choice.json"), pool, next: () => null,
    ...(health !== undefined && { health }) });
}

test("GET /api/health answers the instance's health view, read fresh on every request", async () => {
  let reads = 0;
  const viewAt = (p99Ms: number): HealthView => ({ loop: { board: { ...READING, p99Ms } }, blocking: SITES.slice(0, 3), measured: measuredOver({ ...READING, p99Ms }), githubCalls: GH_CALLS });
  const board = boardWith(() => { reads += 1; return viewAt(reads); });
  assert.deepEqual(await board.api("GET", "/api/health", { body: {} }), [200, viewAt(1)]);
  const [, again] = await board.api("GET", "/api/health", { body: {} });
  assert.equal((again as HealthView).loop.board.p99Ms, 2);
});

test("a board made without health does not serve the route, as an instance from before it", async () => {
  assert.deepEqual(await boardWith().api("GET", "/api/health", { body: {} }), [404, { error: "no route GET /api/health" }]);
});

test("an interval override is a whole number of ms above 0 in ATOMAUT_<name>, and anything else keeps the constant", () => {
  assert.equal(intervalMs({ ATOMAUT_TICK_MS: "1500" }, "TICK_MS", 30_000), 1500);
  for (const bad of [undefined, "", "0", "-5", "1.5", "soon"]) assert.equal(intervalMs({ ATOMAUT_TICK_MS: bad }, "TICK_MS", 30_000), 30_000, String(bad));
  assert.equal(intervalMs({ ATOMAUT_TRACKER_MS: "900" }, "TICK_MS", 30_000), 30_000, "each override names its own interval");
});

test("the request thread's health is both loops, how old the board thread's snapshot is, the board thread's spawns, and the request thread's own count", () => {
  const requests = { ...READING, p99Ms: 4 };
  const latest = { snapshot: { loop: READING, blocking: SITES.slice(0, 2), githubCalls: GH_CALLS }, receivedAt: 1000 };
  assert.deepEqual(requestHealthView(requests, latest, { now: 3500, syncCalls: 0 }), { loop: { requests, board: READING }, boardSnapshotAgeMs: 2500, blocking: SITES.slice(0, 2), requestThreadSyncCalls: 0, figures: null, watchdog: null, load: null, eventSources: null, githubCalls: GH_CALLS });
  assert.equal(requestHealthView(requests, latest, { now: 900, syncCalls: 0 }).boardSnapshotAgeMs, 0, "a clock that steps back never reads a negative age");
});

test("the request thread counts and says each synchronous spawn after it listens, and none before", () => {
  const real = childProcess.spawnSync;
  childProcess.spawnSync = (() => ({ status: 0 })) as unknown as typeof childProcess.spawnSync;
  const said: string[] = [];
  const health = startRequestHealth({ latest: () => ({ snapshot: { loop: READING, blocking: [], githubCalls: null }, receivedAt: 0 }), now: () => 0, err: (line) => { said.push(line); } });
  childProcess.spawnSync("sh", ["-c", "true"]);
  assert.equal(health.view().requestThreadSyncCalls, 0, "a spawn before it listens is its start's");
  assert.deepEqual(said, []);
  health.listening();
  childProcess.spawnSync("sh", ["-c", "true"]);
  assert.equal(health.view().requestThreadSyncCalls, 1);
  assert.match(said.join(""), /^ERROR request thread: synchronous sh at \S+\n$/);
  childProcess.spawnSync = real;
  syncBuiltinESMExports();
});

const CALLS = { linear: { calls: 400, failures: 2, failuresPer100: 0.5 }, github: { calls: 0, failures: 0, failuresPer100: 0 }, herdr: { calls: 100, failures: 0, failuresPer100: 0 } };

const POOL = {
  runs: { sinceLastStartMs: 60_000, startable: 2, freeSlots: 1, starting: 0, oldestStartingMs: null, holding: null },
  fill: { sinceLastCompletedMs: 4000, lastEarlyReturn: { reason: "a read of the tracker or the code host failed: fetch failed", agoMs: 9000 } },
};

test("the board thread's snapshot carries the figures: the loop over a minute and an hour, the holds and calls of the hour, the pool's runs and passes, and the instance's age", () => {
  const hour = { p50Ms: 2, p99Ms: 80, maxMs: 900, windowMs: 3_600_000 };
  const health: HealthView = { loop: { board: READING }, blocking: [], measured: { loop: READING, hour, holds: 7, calls: CALLS }, githubCalls: null };
  const board = { store: { get: () => ({ entries: [], max: 3, paused: false }) }, update: () => null, pool: { figures: () => POOL } } as unknown as Parameters<typeof snapshotOf>[0];
  const snapshot = snapshotOf(board, null, { health, at: 1_761_400_100_000, figures: figuresOf(board, health, { at: 1_761_400_100_000, startedAt: 1_761_400_000_000 }) ?? undefined });
  assert.deepEqual(snapshot.figures, {
    at: 1_761_400_100_000, uptimeMs: 100_000,
    loop: { lastMinute: { p50Ms: READING.p50Ms, p99Ms: READING.p99Ms }, lastHour: { p50Ms: 2, p99Ms: 80 } },
    syncHolds: { lastHour: 7, holdMs: 100 }, calls: CALLS, outsideCalls: { calls: 500, failures: 2, failuresPer100: 0.4 }, ...POOL,
  });
  assert.equal(figuresOf({ pool: {} } as unknown as Parameters<typeof figuresOf>[0], health, { at: 5, startedAt: 0 }), null, "a pool that keeps none gives none");
});

test("/api/health serves the figures as the latest snapshot holds them, with the snapshot's age, and the watchdog's record when it has restarted anything", () => {
  const figures = figuresOf({ pool: { figures: () => POOL } } as unknown as Parameters<typeof figuresOf>[0], { loop: { board: READING }, blocking: [], measured: measuredOver(READING), githubCalls: null }, { at: 1000, startedAt: 0 });
  const watchdog = { restartsLastHour: 1, restartsLastDay: 1, restartsTotal: 1, last: { at: 1, reason: "no-fill" as const, detail: "no fill() pass has completed for 5.2 min" } };
  const view = requestHealthView(READING, { snapshot: { loop: READING, blocking: [], figures }, receivedAt: 1000 }, { now: 4000, syncCalls: 0, watchdog });
  assert.deepEqual([view.figures, view.boardSnapshotAgeMs, view.watchdog], [figures, 3000, watchdog]);
  const page = { linear: { calls: 100, failures: 100, failuresPer100: 100 }, github: { calls: 0, failures: 0, failuresPer100: 0 }, herdr: { calls: 0, failures: 0, failuresPer100: 0 } };
  const joined = requestHealthView(READING, { snapshot: { loop: READING, blocking: [], figures }, receivedAt: 1000 }, { now: 4000, syncCalls: 0, pageCalls: page });
  assert.deepEqual(joined.figures?.calls.linear, { calls: 100, failures: 100, failuresPer100: 100 }, "the page's reads are the instance's calls too");
  assert.deepEqual(joined.figures?.outsideCalls, { calls: 100, failures: 100, failuresPer100: 100 }, "the one failure figure is worked out again with the page's calls in it (A11-436)");
});

test("the page's thread reads the watchdog's record from its file at most every few seconds, and says nothing of a watchdog that never acted or whose file cannot be read", () => {
  const path = join(temporaryDirectory("watchdog-view-"), "tickets", "watchdog.json");
  let clock = 1_000_000;
  const view = cachedWatchdogView(path, () => clock);
  assert.equal(view(), null, "no file: nothing restarted");
  mkdirSync(dirname(path), { recursive: true });
  writeRecord(path, withRestart(emptyRecord(), { at: clock - 60_000, reason: "no-start", detail: "2 queued runs could start" }));
  assert.equal(view(), null, "the record written a moment ago is not read yet: the view is kept for a few seconds");
  clock += VIEW_CACHE_MS;
  assert.deepEqual(view(), { restartsLastHour: 1, restartsLastDay: 1, restartsTotal: 1, last: { at: 940_000, reason: "no-start", detail: "2 queued runs could start" } });
  writeFileSync(path, "{ torn");
  clock += VIEW_CACHE_MS;
  const unreadable = view();
  assert.deepEqual([unreadable?.restartsLastDay, unreadable?.restartsTotal, typeof unreadable?.unreadable], [0, 0, "string"], "a file that cannot be read says so rather than showing no restarts, and does not fail the route");
});

test("the last hour's reading is kept for a few seconds, because the snapshot that carries it follows every queue change", () => {
  let clock = 1000;
  let reads = 0;
  const hour = memoOver(() => ++reads, 5000, () => clock);
  assert.deepEqual([hour(), hour()], [1, 1], "a second read inside the time is the first's");
  clock += 5000;
  assert.equal(hour(), 2, "and it is worked out again when the time is up");
});

test("HEY-274: the board's own load crosses to the request thread in the snapshot, and /api/health serves it", () => {
  const load = { minutes: [{ endedAt: 60_000, writtenBytes: 1_200_000, blockMs: 140 }], share: null, ownStalls: [] };
  const health: HealthView = { loop: { board: READING }, blocking: [], measured: measuredOver(READING), githubCalls: null, load };
  const board = { store: { get: () => ({ entries: [], max: 3, paused: false }) }, update: () => null, pool: {} } as unknown as Parameters<typeof snapshotOf>[0];
  const snapshot = snapshotOf(board, null, { health, at: 1000 });
  assert.deepEqual(requestHealthView(READING, { snapshot, receivedAt: 1000 }, { now: 1000, syncCalls: 0 }).load, load);
});

test("HEY-490: the board thread's holds go from the view to the figures, and are absent while nothing watches the thread", () => {
  const hour = { p50Ms: 1, p99Ms: 90, maxMs: 2020, windowMs: 3_600_000 };
  const calls = measuredOver(READING).calls;
  const holds = { lastHour: 4, longestMs: 4256, longestIn: "lstatSync at src/a.ts:105" };
  const viewOf = (figures: () => typeof holds | undefined) => healthView({ read: () => READING, readHour: () => hour }, { worst: () => [] }, { sources: { holds: { total: () => 0 }, calls: { figures: () => calls }, loopHolds: { figures } } });
  assert.deepEqual(figuresFrom(viewOf(() => holds))?.loopHolds, holds);
  assert.equal("loopHolds" in viewOf(() => undefined).measured, false);
  const unwatchedFigures = present(figuresFrom(viewOf(() => undefined)), "the figures built from the board view");
  assert.equal("loopHolds" in unwatchedFigures, false);
});

function figuresFrom(view: HealthView) {
  return figuresOf({ pool: { figures: () => ({ runs: {}, fill: {} }) } } as never, view, { at: 2000, startedAt: 1000 });
}

test("HEY-490: the hold watcher runs unless ATOMAUT_LOOP_HOLDS says off", () => {
  assert.equal(isHoldWatcherOn({}), true);
  assert.equal(isHoldWatcherOn({ ATOMAUT_LOOP_HOLDS: "off" }), false);
});
