/**
 * no-token: none -- every check's reading is injected: no `node`, PATH, Keychain, service manager or port is asked
 */

import type { DoctorDependencies } from "../doctor-dependencies.types.ts";
import { NOW, assertRow, byName, dependencies, HOST } from "../fake-machine-fixture.ts";
import { test } from "node:test";
import { diagnose } from "../diagnose.ts";
import assert from "node:assert/strict";
import { report } from "../report.ts";
import { flakesPath, type Flake, recordFlakes } from "../../../ticket-mode/pull-reading/flakes.ts";
import { temporaryDirectoryForFile } from "../../../lib/temporary-fixture.ts";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { defaultDoctorDependencies } from "../machine-dependencies.ts";
import type { HealthFigures } from "../../../ticket-mode/instance-health/health-figures.ts";

const checksOf = async (over: Partial<DoctorDependencies> = {}) => byName(await diagnose(dependencies(over)));

const FLAKY: DoctorDependencies["flakes"] = () => ({ limit: 3, days: 7, tests: [{ test: "src/packaging/row-specification/region-paths-checkout.test.ts > a checkout leaves nothing behind", check: "suite (2)", count: 3, last: NOW, runs: ["https://github.com/a11ign/agent-org/actions/runs/40382975143/job/2"] }] });

test("A11-300: `flaky tests` passes while no test has flaked three times in seven days, and warns, naming each test and how often it flaked, when one has", async () => {
  assertRow(await checksOf(), "flaky tests", { ok: true, detail: "no test has flaked 3 times in 7 days" });
  const flaky = await checksOf({ flakes: FLAKY });
  assertRow(flaky, "flaky tests", { ok: true, detail: "src/packaging/row-specification/region-paths-checkout.test.ts > a checkout leaves nothing behind (suite (2)) flaked 3 times", fix: /needs a fix: the chairman's session files a ticket for each one listed/ });
  assert.equal(flaky["flaky tests"].warning, true, "a warning, not a failure: the install works, so the exit code is unchanged");
  assert.match(report(Object.values(flaky)), /WARN/);
});

test("A11-300: an unreadable flake log FAILS the `flaky tests` row, saying why and what to do, rather than reading as no flaky test", async () => {
  const unreadable: DoctorDependencies["flakes"] = (stateDirectory) => ({ limit: 3, days: 7, tests: [], unreadable: `${flakesPath(stateDirectory)} is not JSON (Unexpected token)` });
  const checks = await checksOf({ flakes: unreadable });
  assertRow(checks, "flaky tests", { ok: false, detail: /flakes\.json is not JSON/, fix: /mend or move .*flakes\.json: the board records no flake while it cannot be read/ });
  const stateDirectory = temporaryDirectoryForFile("doctor-flakes-bad-");
  mkdirSync(join(stateDirectory, "tickets"), { recursive: true });
  writeFileSync(flakesPath(stateDirectory), "{ not a list");
  assert.match(defaultDoctorDependencies().flakes(stateDirectory).unreadable ?? "", /is not JSON/, "the real reading says it too");
});

test("A11-300: the flakes doctor reads are the ones the pool wrote to flakes.json in the board's state, three in seven days", () => {
  const stateDirectory = temporaryDirectoryForFile("doctor-flakes-");
  const at = Date.now();
  const flake = (days: number): Flake => ({ test: "a.test.ts > one", check: "suite (2)", run: `https://github.com/a11ign/agent-org/actions/runs/${days}/job/1`, head: "fc707690".padEnd(40, "0"), pull: "https://github.com/a11ign/agent-org/pull/1946", at: at - days * 86_400_000 });
  recordFlakes(flakesPath(stateDirectory), [flake(1), flake(2)], at);
  assert.deepEqual(defaultDoctorDependencies().flakes(stateDirectory).tests, [], "two flakes are not enough");
  recordFlakes(flakesPath(stateDirectory), [flake(3)], at);
  assert.deepEqual(defaultDoctorDependencies().flakes(stateDirectory).tests.map(({ test, count }) => [test, count]), [["a.test.ts > one", 3]]);
  assert.deepEqual(defaultDoctorDependencies().flakes(join(stateDirectory, "absent")).tests, [], "no log is nothing flaky");
});

const FIGURES: HealthFigures = {
  at: 0, uptimeMs: 3_600_000, loop: { lastMinute: { p50Ms: 1, p99Ms: 18 }, lastHour: { p50Ms: 2, p99Ms: 40 } }, syncHolds: { lastHour: 2, holdMs: 100 },
  calls: { linear: { calls: 400, failures: 2, failuresPer100: 0.5 }, github: { calls: 1_000, failures: 0, failuresPer100: 0 }, herdr: { calls: 600, failures: 0, failuresPer100: 0 } },
  outsideCalls: { calls: 2_000, failures: 2, failuresPer100: 0.1 },
  runs: { sinceLastStartMs: 60_000, startable: 0, freeSlots: 1, starting: 0, oldestStartingMs: null, holding: null }, fill: { sinceLastCompletedMs: 3_000, lastEarlyReturn: null, held: [] },
};
const boardRows = async (over: Partial<DoctorDependencies>) => Object.entries(await checksOf(over)).filter(([name]) => name.startsWith("board "));

test("HEY-28: doctor reads its event loop and page reads rows from the minutes in the state directory, of a slow minute too", async () => {
  const minute = `${JSON.stringify({ at: NOW, p99Ms: 130, live: 1, reads: { "/api/config": [3] } })}\n`;
  const host = JSON.stringify({ ...JSON.parse(HOST), stateDir: "/state" });
  const readFile = (path: string) => (path === "/state/loop-minutes.jsonl" ? minute : host);
  const rows = await checksOf({ readFile });
  assert.deepEqual([rows["event loop"]?.ok, rows["page reads"]?.ok, rows["live-run hour"]], [false, true, undefined]);
  assert.match(rows["event loop"].detail, /p99 130 ms/);
});

const entry = (at: number, from: string, to: string) => JSON.stringify({ at, from, to, reading: { ok: true, findings: [{ unit: "gh", problem: "DIVERGED" }] } });

test("HEY-37: doctor reads its host-check history row from the history in agent-org's home, and warns when there is none", async () => {
  const history = `${entry(NOW - 2, "v0.1.0", "v0.2.0")}\n${entry(NOW - 1, "v0.2.0", "v0.3.0")}\n`;
  const readFile = (path: string) => (path === "/home/me/.atomaut/host-check-history.jsonl" ? history : HOST);
  const rows = await checksOf({ readFile });
  assert.deepEqual([rows["host-check history"]?.ok, rows["update readings"]], [false, undefined]);
  assert.match(rows["host-check history"].detail, /gh was DIVERGED at /);
  const none = await checksOf();
  assert.deepEqual([none["host-check history"], none["update readings"]?.warning], [undefined, true]);
});

test("HEY-30: doctor reads its page draws row from the reports in the state directory", async () => {
  const draw = `${JSON.stringify({ page: "Plugins", kind: "first-load", ms: 1400, skeleton: true, at: NOW })}\n`;
  const host = JSON.stringify({ ...JSON.parse(HOST), stateDir: "/state" });
  const readFile = (path: string) => (path === "/state/tickets/page-draws.jsonl" ? draw : host);
  const rows = await checksOf({ readFile });
  assert.deepEqual([rows["page draws"]?.ok, rows["draw-report hour"]], [false, undefined]);
  assert.match(rows["page draws"].detail, /Plugins first-load p95 1400 ms/);
});

test("A11-363: doctor says one ok row when the board's figures are under their limits and the watchdog has restarted nothing", async () => {
  const rows = await boardRows({ boardFigures: async () => FIGURES });
  assert.deepEqual(rows.map(([name, check]) => [name, check.ok, check.warning]), [["board health", true, undefined]]);
  assert.match(rows[0]![1].detail, /loop p99 18 ms over the last minute and 40 ms over the last hour, and no call failure rate over 1%/);
});

test("A11-363: doctor warns for a loop p99 over 100 ms, call failures over 1%, and any watchdog restart in the last day, one row each, with the numbers", async () => {
  const sick: HealthFigures = { ...FIGURES, loop: { lastMinute: { p50Ms: 1, p99Ms: 1_200 }, lastHour: { p50Ms: 2, p99Ms: 40 } }, calls: { ...FIGURES.calls, linear: { calls: 100, failures: 4, failuresPer100: 4 } } };
  const watchdog = { restartsLastHour: 1, restartsLastDay: 2, restartsTotal: 5, last: { at: 1, reason: "no-answer" as const, detail: "/api/health has not answered for 31 s (ECONNREFUSED)" } };
  const rows = await boardRows({ boardFigures: async () => sick, watchdog: () => watchdog });
  assert.deepEqual(rows.map(([name, check]) => [name, check.ok, check.warning]), [["board loop", true, true], ["board calls", true, true], ["board watchdog", true, true]], "warnings: the exit code is the same");
  assert.deepEqual(rows.map(([, check]) => check.detail), [
    "Event loop lag p99 is 1.2 s over the last minute, over 100 ms: background work is holding the board",
    "Linear calls fail 4 in 100 (4 of 100 in the last hour), over 1",
    "The watchdog restarted the board 2 times in the last day; the last was for no-answer: /api/health has not answered for 31 s (ECONNREFUSED)",
  ]);
});

test("A11-363: a watchdog restart is flagged even when the instance is not running, and an instance that serves no figures says nothing of them", async () => {
  const watchdog = { restartsLastHour: 1, restartsLastDay: 1, restartsTotal: 1, last: { at: 1, reason: "no-fill" as const, detail: "no fill() pass has completed for 5.2 min" } };
  const stoppedRows = await boardRows({ serviceState: (name) => (name === "instance" ? "stopped" : "running"), boardFigures: async () => { throw new Error("must not be asked"); }, watchdog: () => watchdog });
  assert.deepEqual(stoppedRows.map(([name]) => name), ["board watchdog"]);
  assert.deepEqual(await boardRows({ boardFigures: async () => null, watchdog: () => null }), []);
});

test("A11-366: doctor lists each open reliability ticket with its current figure, and warns for one at its threshold", async () => {
  const spec = { figure: "sync-holds", threshold: 10, windowMs: 86_400_000 } as const;
  const watch = (key: string, state: "open" | "held") => ({ key, title: `Title ${key}`, url: null, spec, origin: "ticket" as const, state, reads: 0, reopens: 0 });
  const rows = Object.entries(await checksOf({ boardFigures: async () => ({ ...FIGURES, syncHolds: { lastHour: 14, holdMs: 100 } }), reliabilityWatches: () => [watch("A11-282", "open"), watch("A11-300", "held")] })).filter(([name]) => name.startsWith("reliability "));
  assert.deepEqual(rows.map(([name, check]) => [name, check.ok, check.warning]), [["reliability A11-282", true, true]], "the held ticket is not listed");
  assert.match(rows[0]![1].detail, /synchronous holds under 10 an hour, for 1d; synchronous holds 14 an hour now; not closed yet/);
  assert.deepEqual(Object.keys(await checksOf({ reliabilityWatches: () => null })).filter((name) => name.startsWith("reliability ")), [], "no record, no rows");
  let asks = 0;
  await diagnose(dependencies({ boardFigures: async () => { asks += 1; return FIGURES; }, reliabilityWatches: () => [watch("A11-282", "open")] }));
  assert.equal(asks, 1, "the board's health rows and the reliability rows share one read of /api/health");
});

test("A11-363: a watchdog service that is not registered is a warning with the command that registers it, not a failure that exits 1 on every machine the update has not reached", async () => {
  const watchdogServiceChecks = await checksOf({ serviceState: (name) => (name === "watchdog" ? "not-registered" : "running") });
  const off = watchdogServiceChecks["watchdog service"];
  assert.deepEqual([off.ok, off.warning, off.fix], [true, true, "run `atomaut start watchdog`"]);
  assert.match(off.detail, /not registered, so a stalled board waits for a person to restart it/);
  const runningWatchdogChecks = await checksOf();
  assert.match(runningWatchdogChecks["watchdog service"].detail, /restarts the instance when it stalls/);
});

test("A11-363: doctor warns that the watchdog's record cannot be read, rather than showing no restarts", async () => {
  const rows = await boardRows({ watchdog: () => ({ restartsLastHour: 0, restartsLastDay: 0, restartsTotal: 0, last: null, unreadable: "Unexpected token in JSON" }) });
  assert.deepEqual(rows.map(([name, check]) => [name, check.warning, check.detail]), [["board watchdog", true, "The watchdog's record cannot be read (Unexpected token in JSON), so its restarts are not counted"]]);
});
