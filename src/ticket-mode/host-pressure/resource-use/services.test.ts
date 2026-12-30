/** HEY-143, HEY-553: services outside the runs are read, a heavy one holds a CPU token, and the memory of a spike under way or repeated */
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";

import { MEMINFO_ENV } from "../../../host/spawn-memory-floor.ts";
import { compareCodeUnits } from "../../../lib/code-unit-order.ts";
import { temporaryDirectory } from "../../../lib/temporary-fixture.ts";
import { lease } from "../../board-figures/budget-figures.test.support.ts";
import { RUNS_CGROUP_ENV } from "../../host-memory/reading.ts";
import { freeMemory, serviceBytes } from "../../jobserver/booking/ledger.ts";
import { budgetFor, waitReason } from "../../jobserver/budget.ts";
import type { Waiter } from "../../jobserver/desk.types.ts";
import { underLeast } from "../../jobserver/desk/desk-whole.ts";
import { underSuiteLeast } from "../../jobserver/waiting/suite-asks.ts";
import { admit } from "../admission.ts";
import { liveSampleSeams, takeSample } from "../sample.ts";
import type { HostSample } from "../sample.types.ts";
import { FLOOR, GB, hostSample } from "../samples.test.support.ts";
import { heldByService, serviceMemory, serviceTokens, serviceWatch, SPIKE_END_MS, SPIKE_MEMORY_MS, SPIKE_SETTLED_MS } from "./services.ts";

const MEMINFO = "MemTotal: 32000000 kB\nMemAvailable: 24000000 kB\nSwapTotal: 8000000 kB\nSwapFree: 7000000 kB\n";
const PSI = "some avg10=0.00 avg60=0.00 avg300=0.00 total=0\nfull avg10=0.00 avg60=0.00 avg300=0.00 total=0\n";

const MANAGER = "user.slice/user-1000.slice/user@1000.service";
const RUNS = `${MANAGER}/agent.slice/agent-org.slice/agent-org-runs.slice`;

/** A user manager's cgroup tree holding the files of `units`, each a path under it with what it uses, and the runs' slice. */
function manager(units: Readonly<Record<string, number>>) {
  const root = temporaryDirectory("host-services-");
  mkdirSync(join(root, RUNS), { recursive: true });
  writeFileSync(join(root, "meminfo"), MEMINFO);
  const usage = Object.entries(units).map(([path, bytes]) => ({ file: join(root, MANAGER, path, "memory.current"), bytes }));
  for (const { file } of usage) mkdirSync(dirname(file), { recursive: true });
  for (const { file, bytes } of usage) writeFileSync(file, `${bytes}\n`);
  for (const { file } of usage) writeFileSync(join(dirname(file), "memory.stat"), "anon 1\n");
  return { ...liveSampleSeams({ [MEMINFO_ENV]: join(root, "meminfo"), [RUNS_CGROUP_ENV]: join(root, RUNS) }), pressure: async () => PSI };
}

/** A sample at `at` with one service of `bytes`. */
const using = (at: number, bytes: number) => hostSample({ at, services: [{ service: "bookctx-mcp.service", bytes, recentBytes: bytes }] });

test("HEY-143: the sample has every service of the user manager outside the runs' slice, and no run's scope or command", async () => {
  const sample = await takeSample(manager({
    "app.slice/bookctx-mcp.service": 700,
    "app.slice/atomaut-herdr.service": 900,
    "session.slice/dbus.service": 5,
    "app.slice/app-ovis.slice/ovis.service": 40,
    "agent.slice/agent-org.slice/agent-org-runs.slice/agent-org-run-HEY_1-1.scope": 1000,
    "agent.slice/agent-org.slice/agent-org-runs.slice/inner.service": 1,
    "init.scope": 3,
  }));
  assert.ok(!("unavailable" in sample));
  assert.deepEqual(sample.services.map(({ service, bytes }) => [service, bytes]).toSorted((a, b) => compareCodeUnits(String(a), String(b))), [["atomaut-herdr.service", 900], ["bookctx-mcp.service", 700], ["dbus.service", 5], ["ovis.service", 40]]);
  assert.deepEqual(sample.scopes.map(({ unit }) => unit), ["agent-org-run-HEY_1"]);
});

const MINUTE = 60_000;
const LOOK = 5000;

/** A watch over one service, looked at every 5 s: `hold` holds `bytes` from `from` to `to`, both looked at, and answers what is held over its use and its tokens at the last look. */
function watched() {
  const watch = serviceWatch();
  const at = (time: number, bytes: number) => {
    const { services } = watch(using(time, bytes));
    return [serviceMemory(services), serviceTokens(services)];
  };
  const hold = (from: number, to: number, bytes: number) => {
    for (let time = from; time < to; time += LOOK) at(time, bytes);
    return at(to, bytes);
  };
  return { at, hold };
}

test("HEY-553: one spike is held through a dip of 30 s, and nothing is held 60 s after it ends", () => {
  const { at, hold } = watched();
  at(0, 0.5 * GB);
  at(5000, 10 * GB);
  assert.deepEqual(hold(10_000, 40_000, 0.5 * GB), [9.5 * GB, 1], "a dip");
  assert.deepEqual(at(45_000, 10 * GB), [0, 1], "the same spike");
  assert.deepEqual(hold(50_000, 50_000 + SPIKE_END_MS - LOOK, 0.5 * GB), [9.5 * GB, 1], "not yet over");
  assert.deepEqual(at(50_000 + SPIKE_END_MS, 0.5 * GB), [0, 0]);
});

test("HEY-553: of two spikes within 60 minutes the second highest peak is held, until the older ended 60 minutes ago", () => {
  const { at, hold } = watched();
  at(0, 0.5 * GB);
  at(5000, 10 * GB);
  assert.deepEqual(hold(10_000, 10_000 + SPIKE_END_MS, 0.5 * GB), [0, 0], "one spike holds nothing");
  at(20 * MINUTE, 6 * GB);
  assert.deepEqual(hold(20 * MINUTE + LOOK, 30 * MINUTE, 0.5 * GB), [5.5 * GB, 1]);
  assert.deepEqual(at(30 * MINUTE + LOOK, 1.25 * GB), [4.75 * GB, 1], "less what it uses");
  const ended = 10_000 + SPIKE_END_MS;
  assert.deepEqual(hold(31 * MINUTE, ended + SPIKE_MEMORY_MS - LOOK, 0.5 * GB), [5.5 * GB, 1]);
  assert.deepEqual(at(ended + SPIKE_MEMORY_MS, 0.5 * GB), [0, 0]);
});

test("HEY-553: a spike counts from the least the service held since its last one, so a steady service is none", () => {
  const { at, hold } = watched();
  assert.deepEqual(hold(0, 2 * MINUTE, 5 * GB), [0, 1], "steady since the watch began");
  at(3 * MINUTE, 1 * GB);
  at(4 * MINUTE, 3 * GB);
  assert.deepEqual(hold(4 * MINUTE + LOOK, 4 * MINUTE + 2 * LOOK, 1 * GB), [2 * GB, 1], "2 GB over the least, though under the first figure");
});

test("HEY-553: a spike that settles over its midpoint ends 10 minutes after its peak", () => {
  const { at, hold } = watched();
  at(0, GB);
  at(5000, 8 * GB);
  assert.deepEqual(hold(10_000, SPIKE_SETTLED_MS, 4.6 * GB), [8 * GB - 4.6 * GB, 1]);
  assert.deepEqual(at(5000 + SPIKE_SETTLED_MS, 4.6 * GB), [0, 1]);
  at(5000 + SPIKE_SETTLED_MS + LOOK, 5 * GB);
  assert.deepEqual(at(5000 + SPIKE_SETTLED_MS + 2 * LOOK, GB), [0, 1], "the base is what it held when the spike ended");
  at(5000 + SPIKE_SETTLED_MS + 3 * LOOK, 9.5 * GB);
  assert.deepEqual(at(5000 + SPIKE_SETTLED_MS + 4 * LOOK, GB), [8.5 * GB, 1], "a higher peak is a new spike, held while it lasts");
});

test("HEY-553: a lease of a service this look could not read has still grown into what it last used", () => {
  const watch = serviceWatch();
  const held = [lease({ service: "bookctx-mcp.service", memoryBytes: 4 * GB, baselineBytes: GB })];
  const free = freeMemory(held, watch(using(0, 3 * GB)));
  const missed = watch(unread(LOOK));
  assert.equal(freeMemory(held, missed), free);
  assert.equal(serviceBytes(missed, "bookctx-mcp.service"), 3 * GB);
});

test("HEY-553: the peak of a spike under way is the most it holds during it", () => {
  const { at } = watched();
  at(0, 0.5 * GB);
  at(5000, 3 * GB);
  at(10_000, 8 * GB);
  assert.deepEqual(at(15_000, 0.5 * GB), [7.5 * GB, 1]);
});

test("HEY-553: what is held by service is listed the most held first, whatever each uses", () => {
  const services = [{ service: "big.service", bytes: 9 * GB, recentBytes: 10 * GB }, { service: "spiky.service", bytes: GB, recentBytes: 5 * GB }];
  assert.deepEqual(heldByService(services), [{ name: "spiky", bytes: 4 * GB }, { name: "big", bytes: GB }]);
});

/** A look at `at` at the service `bookctx-mcp.service` that could not read it. */
const unread = (at: number): HostSample => hostSample({ at, services: [], unreadServices: ["bookctx-mcp.service"] });

/** A watch that has seen the service spike to 6 GB twice, five minutes apart. */
function spikedTwice() {
  const watch = serviceWatch();
  watch(using(0, 0.5 * GB));
  for (const start of [LOOK, 5 * MINUTE]) oneSpike(watch, start);
  return watch;
}

/** Show `watch` a spike to 6 GB that starts at `start` and is over {@link SPIKE_END_MS} later. */
function oneSpike(watch: ReturnType<typeof serviceWatch>, start: number): void {
  watch(using(start, 6 * GB));
  watch(using(start + LOOK, 0.5 * GB));
  watch(using(start + LOOK + SPIKE_END_MS, 0.5 * GB));
}

test("HEY-553: a look that cannot read a service gives no figure and keeps its spikes; a service that has ended is forgotten", () => {
  const kept = spikedTwice();
  assert.deepEqual(kept(unread(10 * MINUTE)).services, []);
  const next = kept(using(10 * MINUTE + LOOK, 0.5 * GB));
  assert.equal(serviceMemory(next.services), 5.5 * GB);
  const gone = spikedTwice();
  gone(hostSample({ at: 10 * MINUTE, services: [] }));
  const afresh = gone(using(10 * MINUTE + LOOK, 0.5 * GB));
  assert.equal(serviceMemory(afresh.services), 0);
});

test("HEY-553: a service whose memory.stat cannot be read is left out of the sample's services and named as unread", async () => {
  const seams = manager({ "app.slice/atomaut-herdr.service": 8000, "app.slice/bookctx-mcp.service": 700 });
  const read = async (path: string): Promise<string> => {
    if (path.endsWith("atomaut-herdr.service/memory.stat")) throw new Error("ENOENT");
    return seams.read(path);
  };
  const sample = await takeSample({ ...seams, read });
  assert.ok(!("unavailable" in sample));
  assert.deepEqual([sample.services.map(({ service }) => service), sample.unreadServices], [["bookctx-mcp.service"], ["atomaut-herdr.service"]]);
});

/** The `service` held for `held` bytes over the gigabyte it uses. */
const holding = (service: string, held: number) => ({ service, bytes: GB, recentBytes: GB + held });

test("HEY-553: the wait of a start and of a command name the services and what is held for each, three at most, the most first", () => {
  const state = { state: "calm", why: "nothing stalls", quiet: 0 } as const;
  const services = [holding("small.service", GB / 2), holding("atomaut-herdr.service", 8 * GB), holding("idle.service", 0), holding("bookctx-mcp.service", GB), holding("d.service", GB / 4), holding("e.service", GB / 4)];
  const sample = hostSample({ availableBytes: 14 * GB + FLOOR, services });
  const words = "(10.0 GB kept for services outside runs: atomaut-herdr 8.0 GB, bookctx-mcp 1.0 GB, small 0.5 GB, and 2 more)";
  const host = { sample: { ...sample, availableBytes: 13 * GB + FLOOR }, state, ledger: [], peaks: {} };
  const started = admit({ role: "worker", keys: [] }, host, { runs: 1, claims: [] });
  assert.ok("wait" in started && started.wait.includes(`1.0 GB free ${words}`), JSON.stringify(started));
  const look = { sample, state, ledger: [], runCores: 0 };
  assert.equal(waitReason({ unit: null, pid: 1 }, { jobs: 1, memoryBytes: 8 * GB }, look), `waits for memory: needs about 8.0 GB, 2.0 GB free ${words}`);
  const waiter = { ask: { pid: 1, name: "replay", at: 0, jobs: 8, minJobs: 8, memoryBytes: 16 * GB }, asker: { unit: null, pid: 1 } } as unknown as Waiter;
  assert.match(underLeast(waiter, look, {}) ?? "", /^waits for memory: needs about 16\.0 GB, 2\.0 GB free \(10\.0 GB kept for services outside runs: atomaut-herdr 8\.0 GB,/);
  const leased = { ...look, ledger: [lease({ service: "atomaut-herdr.service", memoryBytes: 0 })] };
  const short = { ...host, sample: { ...sample, availableBytes: 5 * GB + FLOOR }, ledger: leased.ledger };
  const startLeased = admit({ role: "worker", keys: [] }, short, { runs: 1, claims: [] });
  assert.ok("wait" in startLeased && !startLeased.wait.includes("herdr"), JSON.stringify(startLeased));
  const commandWait = underLeast(waiter, leased, {}) ?? "";
  assert.doesNotMatch(commandWait, /herdr/);
  const startWait = waitReason({ unit: null, pid: 1 }, { jobs: 1, memoryBytes: 30 * GB }, leased) ?? "";
  assert.doesNotMatch(startWait, /herdr/);
});

test("HEY-553: the wait of a test suite names the services too, and none that a lease covers", () => {
  const sample = hostSample({ availableBytes: 14 * GB + FLOOR, services: [holding("bookctx-mcp.service", 10 * GB)] });
  const look = { sample, state: null, ledger: [], runCores: 0 };
  const waiter = { ask: { pid: 1, name: "check:changed", at: 0, suite: true }, asker: { unit: null, pid: 1 } } as unknown as Waiter;
  const wait = underSuiteLeast(waiter, look, { least: 3, peaks: {} }) ?? "";
  assert.match(wait, /^waits for memory: .* free \(10\.0 GB kept for services outside runs: bookctx-mcp 10\.0 GB\)$/);
  const leased = { ...look, sample: { ...sample, availableBytes: 3 * GB + FLOOR }, ledger: [lease({ service: "bookctx-mcp.service", memoryBytes: 0 })] };
  const leasedWait = underSuiteLeast(waiter, leased, { least: 3, peaks: {} }) ?? "";
  assert.match(leasedWait, /^waits for memory: .* free$/);
});

test("HEY-553: with nothing held for a service the wait says nothing of services", () => {
  const sample = hostSample({ availableBytes: 3 * GB + FLOOR, services: [holding("idle.service", 0)] });
  const look = { sample, state: null, ledger: [], runCores: 0 };
  assert.equal(waitReason({ unit: null, pid: 1 }, { jobs: 1, memoryBytes: 8 * GB }, look), "waits for memory: needs about 8.0 GB, 1.5 GB free");
});

test("HEY-143: a service that never used a gigabyte holds nothing", () => {
  const watch = serviceWatch();
  watch(using(0, 0.9 * GB));
  const after = watch(using(5000, 0.1 * GB));
  assert.deepEqual([serviceMemory(after.services), serviceTokens(after.services)], [0, 0]);
});

test("HEY-143: what a heavy service holds is free neither to a start nor to a worker's budget", () => {
  const sample = hostSample({ availableBytes: 14 * GB + FLOOR, services: [{ service: "bookctx-mcp.service", bytes: GB, recentBytes: 11 * GB }] });
  const state = { state: "calm", why: "nothing stalls", quiet: 0 } as const;
  assert.deepEqual(admit({ role: "worker", keys: [] }, { sample: { ...sample, availableBytes: 13 * GB + FLOOR }, state, ledger: [], peaks: {} }, { runs: 1, claims: [] }), {
    wait: "waits for memory: needs about 4.0 GB (assumed: no worker run of its kind has been measured), 1.0 GB free (10.0 GB kept for services outside runs: bookctx-mcp 10.0 GB); 2 cores and 2.0 GB kept for short work", brief: "needs 4.0 GB", on: "memory",
  });
  const budget = budgetFor({ unit: null, pid: 1 }, { sample, state, ledger: [], runCores: 0 });
  assert.deepEqual([budget.memoryBytes, budget.jobs], [2 * GB, 13]);
});

test("HEY-143: a service's page cache and reclaimable slab are free memory, not what it holds, so reading files makes no service heavy", async () => {
  const seams = manager({ "app.slice/atomaut-herdr.service": 8000 });
  const stat = "anon 200\nshmem 700\nactive_file 400\ninactive_file 6000\nslab_reclaimable 500\ninactive_anon 1000\n";
  const read = async (path: string): Promise<string> => (path.endsWith("memory.stat") ? stat : seams.read(path));
  const sample = await takeSample({ ...seams, read });
  assert.ok(!("unavailable" in sample));
  assert.deepEqual(sample.services.map(({ bytes }) => bytes), [1100]);
});
