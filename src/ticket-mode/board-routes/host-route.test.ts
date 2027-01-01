import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";

import { allowClearing, readCompileCache, statusPath } from "../../compile-cache/status.ts";
import { SERVICE_NAMES, type ServiceName } from "../../install/service.ts";
import { readUpdateStatus } from "../../install/update/update-safety.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { GB, hostSample, scopeSample } from "../host-pressure/samples.test.support.ts";
import { hostReader, hostRoute, pressureRead, readHost, stateCall } from "./host-route.ts";
import type { HostDependencies, LeaseFigures, PressureFigures } from "./host-route.types.ts";
import { mcpRoutes } from "./mcp-routes.ts";

const PRESSURE = { unavailable: "no PSI", held: [], frozen: [] };

const STATUS = { checkedAt: "2026-12-04T20:53:00.000Z", channel: "release", installed: "v0.364.3", latest: "v0.365.0", latestSince: "2026-12-04T19:00:00Z" };

const CACHE = { kind: "absent", clearingAllowed: false } as const;

/** A host whose terminal is stopped, whose watchdog's state cannot be read, and whose update status file is `STATUS`. */
const DEPS: HostDependencies = {
  load: () => [17.2, 15.1, 12.4], cores: () => 16,
  state: async (name: ServiceName) => {
    if (name === "watchdog") throw new Error("did not answer within 5 s");
    return name === "terminal" ? "stopped" : "running";
  },
  update: () => readUpdateStatus("/home/user/.agent-org/update-status.json", () => JSON.stringify(STATUS)),
  compileCache: async () => CACHE,
  pressure: () => PRESSURE,
};

test("HEY-690: the line for GitHub's jobs is served once the watch has kept one, and not before", async () => {
  const githubLine = { organisations: {}, repositories: {}, minutes: 15 };
  const served = await readHost({ ...DEPS, githubLine: async () => githubLine });
  assert.deepEqual(served.githubLine, githubLine);
  assert.equal(Object.hasOwn(await readHost({ ...DEPS, githubLine: async () => undefined }), "githubLine"), false);
});

test("the host's load, cores, each service's state and the update status are read; a service whose state throws is unknown with why, and the rest are read", async () => {
  const host = await readHost(DEPS);
  assert.deepEqual(host, {
    load: [17.2, 15.1, 12.4], cores: 16,
    services: [
      { name: "herdr", state: "running" }, { name: "instance", state: "running" }, { name: "ui", state: "running" }, { name: "terminal", state: "stopped" },
      { name: "auto-update", state: "running" }, { name: "watchdog", state: "unknown", why: "did not answer within 5 s" },
      { name: "listener", state: "running" },
    ],
    update: { kind: "status", status: STATUS },
    compileCache: CACHE,
    pressure: PRESSURE,
  });
  assert.deepEqual(host.services.map(({ name }) => name), [...SERVICE_NAMES], "every service, in SERVICE_NAMES' order");
});

test("the route answers only GET /api/host, and is one of the MCP routes", async () => {
  const host = () => readHost(DEPS);
  assert.deepEqual(await hostRoute({ host }, "GET", "/api/host"), [200, await readHost(DEPS)]);
  assert.equal(await hostRoute({ host }, "POST", "/api/host"), undefined);
  assert.equal(await hostRoute({ host }, "GET", "/api/hosts"), undefined);
  const dependencies = { source: {} as never, now: () => 0, codeHost: {} as never, repositories: async () => [], host };
  assert.deepEqual(await mcpRoutes(dependencies, { method: "GET", path: "/api/host", body: {} }), [200, await readHost(DEPS)]);
});

test("HEY-143: the pressure read gives the state, the figures, what waits to fit and what is frozen by its ticket's key", () => {
  const heavy = { service: "bookctx-mcp.service", bytes: GB, recentBytes: 10 * GB };
  const sample = hostSample({ availableBytes: 18 * GB, swapFreeBytes: 5 * GB, load: 9.1, services: [{ service: "dbus.service", bytes: 5, recentBytes: 5 }, heavy] });
  const held = [{ run: "HEY-12", wait: "waits for memory: needs about 6.0 GB (assumed), 4.1 GB free", brief: "needs 6.0 GB" }];
  const frozen = [{ unit: "agent-org-run-HEY_7", since: 5, bytes: 6 * GB }];
  const share = { disk: null, cpu: 0.5 };
  assert.deepEqual(pressureRead({ sample, state: { state: "busy", why: "cpu", quiet: 0, setAside: ["cpu"] }, ledger: [], share, held, frozen }), {
    board: { share, setAside: ["cpu"] },
    state: "busy", psi: sample.psi, availableBytes: 18 * GB, totalBytes: 32 * GB, swapUsedBytes: 3 * GB, swapTotalBytes: 8 * GB, load: 9.1, cores: 16, services: [heavy],
    tokens: { cores: 16, free: 15, reserve: { tokens: 2, memoryBytes: 2 * GB }, runs: 0, runCores: 0, services: 1, leases: [] },
    held: [{ run: "HEY-12", reason: held[0].wait, brief: "needs 6.0 GB" }], frozen: [{ run: "HEY-7", since: 5, bytes: 6 * GB }],
  });
});

test("HEY-143: a host that cannot be read is served with why, and still with what waits and what is frozen", () => {
  const unread = { at: 0, unavailable: "no PSI", cores: 4, freeBytes: 1 };
  assert.deepEqual(pressureRead({ sample: unread, state: null, ledger: [], held: [], frozen: [] }), { unavailable: "no PSI", held: [], frozen: [] });
});

test("HEY-143: a board with no jobserver serves no pressure", async () => {
  const without = { ...DEPS, pressure: undefined };
  assert.equal("pressure" in await readHost(without), false);
});

const lease = (id: string, unit: string | null, over: LeaseFigures) => ({ id, unit, ...over, pid: 2, at: 0, baselineBytes: 0 });

test("HEY-156: the pressure read names what holds the tokens: each lease and its holder, the runs, the services and the reserve", () => {
  const heavy = { service: "bookctx-mcp.service", bytes: GB, recentBytes: 10 * GB };
  const ledger = [lease("a", null, { name: "build", jobs: 2, memoryBytes: GB }), lease("b", "agent-org-run-HEY_140", { name: "dev-loop", jobs: 11, memoryBytes: 6 * GB })];
  const read = pressureRead({ sample: hostSample({ services: [heavy] }), state: { state: "calm", why: "nothing stalls", quiet: 0 }, ledger, runs: 2, held: [], frozen: [] });
  assert.deepEqual("tokens" in read ? read.tokens : null, {
    cores: 16, free: 0, reserve: { tokens: 2, memoryBytes: 2 * GB }, runs: 2, runCores: 2, services: 1,
    leases: [{ name: "dev-loop", holder: "HEY-140", jobs: 11, memoryBytes: 6 * GB }, { name: "build", holder: "a shell", jobs: 2, memoryBytes: GB }],
  });
});

test("HEY-320: the compile cache's status file is served as read: none, unreadable with why, or its figures, with whether the pile may go", async () => {
  const home = temporaryDirectory("compile-cache-route-");
  const served = async () => {
    const host = await readHost({ ...DEPS, compileCache: () => readCompileCache({}, home) });
    return host.compileCache;
  };
  assert.deepEqual(await served(), { kind: "absent", clearingAllowed: false });
  const path = statusPath({}, home);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, "{half");
  const unreadable = await served();
  assert.equal(unreadable?.kind, "unreadable");
  assert.match(unreadable?.kind === "unreadable" ? unreadable.why : "", /JSON/);
  writeFileSync(path, JSON.stringify({ endedAt: "2026-12-23T00:00:00.000Z" }));
  assert.deepEqual(await served(), { kind: "unreadable", why: "it has no firstRunAt date", clearingAllowed: false });
  const status = { firstRunAt: "2026-12-23T00:00:00.000Z", endedAt: "2026-12-23T00:10:00.000Z", complete: true, left: { entries: 3, bytes: 4096 } };
  writeFileSync(path, JSON.stringify(status));
  assert.deepEqual(await served(), { kind: "status", status, clearingAllowed: false });
  const whyUnreadable = async (over: object) => {
    writeFileSync(path, JSON.stringify({ ...status, ...over }));
    const read = await served();
    return read?.kind === "unreadable" ? read.why : read?.kind;
  };
  assert.equal(await whyUnreadable({ removed: null, left: null, waiting: null }), "its removed figure is not a count of entries and bytes");
  assert.equal(await whyUnreadable({ left: { entries: "3", bytes: 4096 } }), "its left figure is not a count of entries and bytes");
  assert.equal(await whyUnreadable({ waiting: { entries: 3 } }), "its waiting figure is not a count of entries and bytes");
  assert.equal(await whyUnreadable({ endedAt: "soon" }), "its endedAt is not a date");
  const lastSetAside = { folder: "v24.21.0-x64-964aae3f-1000", at: "2026-12-23T00:05:00.000Z", indexBytes: 716_550_144 };
  writeFileSync(path, JSON.stringify({ ...status, lastSetAside }));
  assert.deepEqual(await served(), { kind: "status", status: { ...status, lastSetAside }, clearingAllowed: false });
  for (const broken of [null, { ...lastSetAside, folder: 1 }, { ...lastSetAside, at: "soon" }, { ...lastSetAside, indexBytes: "1" }]) {
    assert.equal(await whyUnreadable({ lastSetAside: broken }), "its lastSetAside is not a folder, a date and a size");
  }
  writeFileSync(path, JSON.stringify(status));
  allowClearing({}, home);
  const cleared = await served();
  assert.equal(cleared?.clearingAllowed, true);
  assert.equal(join(home, ".atomaut", "compile-cache-status.json"), path, "CONTROL: the file is under the home the test made");
});

test("HEY-397: the reviewer's Codex limits are served when the board has a reader of them", async () => {
  const reviewLimits = { limits: { kind: "missing" }, pace: { fiveHour: "unknown", week: "unknown" }, fallback: true } as const;
  const withReader = await readHost({ ...DEPS, reviewLimits: async () => reviewLimits });
  assert.deepEqual(withReader.reviewLimits, reviewLimits);
  assert.equal("reviewLimits" in await readHost(DEPS), false);
});

test("HEY-451: the pressure read gives the share in use, whether the load holds, and the run with the most runnable processes", () => {
  const scopes = [scopeSample({ unit: "agent-org-run-HEY_7", scope: "s", bytes: GB, runnable: 50 })];
  const read = (inUse: number, setAside: readonly "load"[] = []) => {
    const served = pressureRead({ sample: hostSample({ load: 41, inUse, runnable: 54, scopes }), state: { state: "calm", why: "", quiet: 0, setAside }, ledger: [], held: [], frozen: [] });
    return "processors" in served ? served.processors : undefined;
  };
  assert.deepEqual(read(0.3), { inUse: 0.3, isHolding: false, runnable: 54, most: { run: "HEY-7", runnable: 50 } });
  assert.equal(read(0.85)?.isHolding, true);
  assert.equal(read(0.85, ["load"])?.isHolding, false);
});

test("HEY-487: the pressure read gives what forces the saves, and leaves it out when there is nothing to give", () => {
  const given = { sample: hostSample(), state: { state: "calm" as const, why: "", quiet: 0 }, ledger: [], held: [], frozen: [] };
  const forcedSaves = { waiting: 0, programs: [] };
  assert.deepEqual((pressureRead({ ...given, forcedSaves }) as PressureFigures).forcedSaves, forcedSaves);
  assert.equal("forcedSaves" in pressureRead(given), false);
});

test("HEY-497: Claude's allowance is served when a run has said it, and left out when none has", async () => {
  const claudeLimits = { week: { usedPercent: 1, resetsAt: 2, at: 3 } };
  const served = await readHost({ ...DEPS, claudeLimits: async () => claudeLimits });
  assert.deepEqual(served.claudeLimits, claudeLimits);
  assert.equal("claudeLimits" in await readHost({ ...DEPS, claudeLimits: async () => null }), false);
});

test("HEY-660: a part that does not answer in time is answered from its last reading with its time, and the rest of the host is fresh", async () => {
  let isStuck = false;
  const clock = { at: 1000 };
  const read = hostReader({ ...DEPS, state: async () => (isStuck ? new Promise(() => {}) : "running"), claudeLimits: () => Promise.reject(new Error("disk gone")) }, { boundMs: 20, now: () => clock.at });
  const first = await read();
  assert.deepEqual(first.stale, [{ part: "claudeLimits", at: null, why: "disk gone" }]);
  isStuck = true;
  clock.at = 9000;
  const second = await read();
  assert.deepEqual(second.services, first.services);
  assert.deepEqual(second.stale?.[0], { part: "services", at: 1000 });
  assert.deepEqual([second.load, second.compileCache], [first.load, CACHE]);
});

test("HEY-660: before their first reading the services are unknown, being read, and the other parts are served", async () => {
  const host = await hostReader({ ...DEPS, state: () => new Promise(() => {}) }, { boundMs: 20, now: () => 0 })();
  assert.deepEqual(host.services, SERVICE_NAMES.map((name) => ({ name, state: "unknown", why: "still being read" })));
  assert.deepEqual([host.compileCache, host.stale], [CACHE, [{ part: "services", at: null }]]);
});

const uiHangs: HostDependencies["state"] = async (name) => (name === "ui" ? new Promise<never>(() => {}) : "running");

test("HEY-660: a service whose state call hangs does not hold back the others, which are read fresh", async () => {
  const host = await hostReader({ ...DEPS, state: uiHangs }, { boundMs: 20, now: () => 0 })();
  assert.deepEqual(host.services, SERVICE_NAMES.map((name) => (name === "ui" ? { name, state: "unknown", why: "still being read" } : { name, state: "running" })));
  assert.deepEqual(host.stale, [{ part: "services", at: null }]);
});

const answering = (result: object) => async () => ({ stdout: "inactive\n", stderr: "", status: null, ...result });

test("HEY-660: a state call keeps any exit code as its result, and throws for one cut at 5 s, not started or stopped by a signal", async () => {
  assert.deepEqual(await stateCall("systemctl", [], answering({ status: 3 })), { status: 3, stdout: "inactive\n", stderr: "" });
  await assert.rejects(stateCall("systemctl", [], answering({ spawnError: "spawn systemctl ETIMEDOUT" })), /^Error: did not answer within 5 s$/);
  await assert.rejects(stateCall("systemctl", [], answering({ spawnError: "spawn systemctl ENOENT" })), /spawn systemctl ENOENT/);
  await assert.rejects(stateCall("systemctl", [], answering({ signal: "SIGKILL" })), /systemctl was stopped before it answered/);
});
