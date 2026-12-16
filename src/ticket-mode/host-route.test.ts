// no-token: none -- the load, cores, service states and update status are stand-ins; no systemctl or launchctl runs
// A11-478: `GET /api/host` answers the host's load against its cores, every agent-org service's state, and the update status file; a service whose state throws is `unknown`, and the others are still read
import assert from "node:assert/strict";
import { test } from "node:test";
import { SERVICE_NAMES, type ServiceName } from "../install/service.ts";
import { readUpdateStatus } from "../install/update-safety.ts";
import { type HostDeps, hostRoute, readHost } from "./host-route.ts";
import { mcpRoutes } from "./mcp-routes.ts";

const STATUS = { checkedAt: "2026-12-04T20:53:00.000Z", channel: "release", installed: "v0.364.3", latest: "v0.365.0", latestSince: "2026-12-04T19:00:00Z" };

/** A host whose terminal is stopped, whose watchdog's state cannot be read, and whose update status file is `STATUS`. */
const DEPS: HostDeps = {
  load: () => [17.2, 15.1, 12.4], cores: () => 16,
  state: async (name: ServiceName) => {
    if (name === "watchdog") throw new Error("did not answer within 5 s");
    return name === "terminal" ? "stopped" : "running";
  },
  update: () => readUpdateStatus("/home/user/.agent-org/update-status.json", () => JSON.stringify(STATUS)),
  memory: async () => ({ totalBytes: 100, availableBytes: 38, swapTotalBytes: 8, swapFreeBytes: 7, runs: ["HEY_114", "HEY_2", "HEY_3", "HEY_4"].map((id, at) => ({ unit: `agent-org-run-${id}`, bytes: 40 - at })) }),
};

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
    memory: { totalBytes: 100, availableBytes: 38, swapTotalBytes: 8, swapFreeBytes: 7 },
    runs: [{ run: "HEY-114", bytes: 40 }, { run: "HEY-2", bytes: 39 }, { run: "HEY-3", bytes: 38 }],
  });
  assert.deepEqual(host.services.map(({ name }) => name), [...SERVICE_NAMES], "every service, in SERVICE_NAMES' order");
});

test("the route answers only GET /api/host, and is one of the MCP routes", async () => {
  const host = () => readHost(DEPS);
  assert.deepEqual(await hostRoute({ host }, "GET", "/api/host"), [200, await readHost(DEPS)]);
  assert.equal(await hostRoute({ host }, "POST", "/api/host"), undefined);
  assert.equal(await hostRoute({ host }, "GET", "/api/hosts"), undefined);
  const deps = { source: {} as never, now: () => 0, codeHost: {} as never, repositories: async () => [], host };
  assert.deepEqual(await mcpRoutes(deps, "GET", "/api/host", {}), [200, await readHost(DEPS)]);
});

test("HEY-141: a memory reading that cannot be made is served with why, and no run", async () => {
  const host = await readHost({ ...DEPS, memory: async () => ({ unavailable: "no meminfo" }) });
  assert.deepEqual([host.memory, host.runs], [{ unavailable: "no meminfo" }, []]);
});

test("HEY-141: the memory is read beside the services' states, not after them", async () => {
  let pending = 0;
  let beside = false;
  const state: HostDeps["state"] = async () => {
    pending += 1;
    await new Promise((done) => setImmediate(done));
    pending -= 1;
    return "running";
  };
  await readHost({ ...DEPS, state, memory: async () => { beside = pending > 0; return { unavailable: "none" }; } });
  assert.equal(beside, true);
});
