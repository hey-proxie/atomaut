/** HEY-143: one look at the host reads its pressure, memory, load and each scope of the runs' slice, and says why when it cannot */
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { MEMINFO_ENV } from "../../host/spawn-memory-floor.ts";
import { present } from "../../lib/present.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { RUNS_CGROUP_ENV } from "../host-memory/reading.ts";
import { liveSampleSeams, runUsage, takeSample } from "./sample.ts";
import type { SampleSeams } from "./sample.types.ts";
import { GB, scopeSample } from "./samples.test.support.ts";

const MEMINFO = "MemTotal: 32000000 kB\nMemAvailable: 24000000 kB\nSwapTotal: 8000000 kB\nSwapFree: 7000000 kB\n";
const PSI = "some avg10=1.00 avg60=0.50 avg300=0.10 total=1\nfull avg10=0.00 avg60=0.00 avg300=0.00 total=0\n";

/** A `memory.stat` of a scope with no page cache. */
const NO_CACHE = "anon 1\n";

/** A scope's files: `bytes` charged to it, of which its `memory.stat` counts what `stat` names. */
const charged = (bytes: number, stat: Readonly<Record<string, number>>): Readonly<Record<string, string>> =>
  ({ "memory.current": `${bytes}\n`, "memory.stat": Object.entries(stat).map(([name, figure]) => `${name} ${figure}\n`).join("") });

/** The seams of a host whose runs' slice holds `scopes`, each a map of its files' texts. */
function host(scopes: Readonly<Record<string, Readonly<Record<string, string>>>>): SampleSeams {
  const root = temporaryDirectory("host-pressure-");
  const slice = join(root, "agent-org-runs.slice");
  mkdirSync(slice);
  writeFileSync(join(root, "meminfo"), MEMINFO);
  for (const [name, files] of Object.entries(scopes)) {
    mkdirSync(join(slice, name));
    for (const [file, text] of Object.entries(files)) writeFileSync(join(slice, name, file), text);
  }
  const live = liveSampleSeams({ [MEMINFO_ENV]: join(root, "meminfo"), [RUNS_CGROUP_ENV]: slice });
  return { ...live, pressure: async () => PSI, load: () => 2.5, cores: () => 16, freeBytes: () => 123, now: () => 1000 };
}

test("HEY-143: the sample has the pressure, memory, load and cores, and each run scope's use", async () => {
  const sample = await takeSample(host({
    "agent-org-run-HEY_114-1797.scope": { "memory.current": "1000\n", "memory.stat": NO_CACHE, "cpu.stat": "usage_usec 500\nuser_usec 400\n" },
    "agent-org-run-HEY_114-cmd-123.scope": { "memory.current": "5000\n", "memory.stat": NO_CACHE },
    "agent-org-run-HEY_9-1.scope": {},
    "session-3.scope": { "memory.current": "9000\n" },
  }));
  assert.ok(!("unavailable" in sample));
  assert.deepEqual([sample.at, sample.load, sample.cores, sample.availableBytes], [1000, 2.5, 16, 24_000_000 * 1024]);
  assert.deepEqual(sample.psi.memory.some, { avg10: 1, avg60: 0.5 });
  assert.deepEqual(sample.scopes.toSorted((a, b) => a.scope.localeCompare(b.scope)), [
    { scope: "agent-org-run-HEY_114-1797.scope", unit: "agent-org-run-HEY_114", bytes: 1000, cpuUsec: 500, swapBytes: 0 },
    { scope: "agent-org-run-HEY_114-cmd-123.scope", unit: "agent-org-run-HEY_114", bytes: 5000, cpuUsec: null, swapBytes: 0 },
  ]);
});

test("HEY-477: a scope's quota is in the sample, and absent when it has none", async () => {
  const files = { "memory.current": "1\n", "memory.stat": NO_CACHE };
  const sample = await takeSample(host({
    "agent-org-run-HEY_9-1.scope": { ...files, "cpu.max": "250000 100000\n" },
    "agent-org-run-HEY_9-2.scope": { ...files, "cpu.max": "max 100000\n" },
  }));
  assert.ok(!("unavailable" in sample));
  assert.deepEqual(sample.scopes.toSorted((a, b) => a.scope.localeCompare(b.scope)).map(({ quota }) => quota), [2.5, undefined]);
});

test("HEY-143: a host with no pressure files is unavailable, saying why, with what a local estimate is made of", async () => {
  const seams = { ...host({}), pressure: async (): Promise<string> => { throw new Error("ENOENT: no such file\nat more"); } };
  assert.deepEqual(await takeSample(seams), { at: 1000, unavailable: "ENOENT: no such file", cores: 16, freeBytes: 123 });
});

test("HEY-143: pressure or memory figures that cannot be parsed are unavailable, never a number standing in", async () => {
  const unparsed = await takeSample({ ...host({}), pressure: async () => "nothing" });
  assert.ok("unavailable" in unparsed && /pressure figures cannot be read/.test(unparsed.unavailable));
  const short = await takeSample({ ...host({}), meminfo: async () => "MemTotal: 1 kB\n" });
  assert.ok("unavailable" in short && /MemAvailable/.test(short.unavailable));
});

test("HEY-143: a slice that cannot be named or listed costs only the scopes", async () => {
  const unnamed = await takeSample({ ...host({}), sliceDir: async () => { throw new Error("no bus"); } });
  const unlisted = await takeSample({ ...host({}), sliceDir: async () => "/nowhere/agent-org-runs.slice" });
  for (const sample of [unnamed, unlisted]) assert.deepEqual("unavailable" in sample ? null : sample.scopes, []);
});

test("HEY-143: a run's use is its own scope's and its heavy commands' together, the largest run first", () => {
  const scopes = [
    scopeSample({ unit: "agent-org-run-HEY_1", scope: "agent-org-run-HEY_1-1.scope", bytes: 4000 }),
    scopeSample({ unit: "agent-org-run-HEY_2", scope: "agent-org-run-HEY_2-1.scope", bytes: 1000 }),
    scopeSample({ unit: "agent-org-run-HEY_2", scope: "agent-org-run-HEY_2-cmd-9.scope", bytes: 5000 }),
  ];
  assert.deepEqual(runUsage(scopes), [{ unit: "agent-org-run-HEY_2", bytes: 6000 }, { unit: "agent-org-run-HEY_1", bytes: 4000 }]);
});

test("HEY-246: what a scope has swapped out counts in its run's use, and a scope with no swap file counts none", async () => {
  const sample = await takeSample(host({
    "agent-org-run-HEY_1-1.scope": { "memory.current": "1000\n", "memory.stat": NO_CACHE, "memory.swap.current": "9000\n" },
    "agent-org-run-HEY_2-1.scope": { "memory.current": "4000\n", "memory.stat": NO_CACHE },
  }));
  assert.ok(!("unavailable" in sample));
  assert.deepEqual(sample.scopes.map(({ swapBytes }) => swapBytes).toSorted((a, b) => a - b), [0, 9000]);
  assert.deepEqual(runUsage(sample.scopes), [{ unit: "agent-org-run-HEY_1", bytes: 10_000 }, { unit: "agent-org-run-HEY_2", bytes: 4000 }]);
});

test("HEY-290: a scope holds what is charged to it less the page cache and reclaimable slab, and tmpfs stays counted", async () => {
  const sample = await takeSample(host({
    "agent-org-run-HEY_1-1.scope": charged(8 * GB, { anon: GB, active_file: 3 * GB, inactive_file: 3 * GB, slab_reclaimable: GB }),
    "agent-org-run-HEY_2-1.scope": charged(8 * GB, { anon: 7 * GB, inactive_file: GB }),
    "agent-org-run-HEY_3-1.scope": charged(3 * GB, { anon: GB, shmem: 2 * GB }),
  }));
  assert.ok(!("unavailable" in sample));
  assert.deepEqual(sample.scopes.toSorted((a, b) => a.scope.localeCompare(b.scope)).map(({ bytes }) => bytes), [GB, 7 * GB, 3 * GB]);
});

test("HEY-290: a scope with no readable memory.stat is left out, as its charge alone counts its cache", async () => {
  const sample = await takeSample(host({ "agent-org-run-HEY_1-1.scope": { "memory.current": "1000\n" } }));
  assert.deepEqual("unavailable" in sample ? null : sample.scopes, []);
});

test("HEY-501: a scope's quota periods and those it was throttled in are in the sample, and absent with no CPU controller", async () => {
  const files = { "memory.current": "1\n", "memory.stat": NO_CACHE };
  const sample = await takeSample(host({
    "agent-org-run-HEY_9-1.scope": { ...files, "cpu.stat": "usage_usec 5\nnr_periods 40\nnr_throttled 30\n" },
    "agent-org-run-HEY_9-2.scope": { ...files, "cpu.stat": "usage_usec 5\n" },
  }));
  assert.ok(!("unavailable" in sample));
  assert.deepEqual(sample.scopes.toSorted((a, b) => a.scope.localeCompare(b.scope)).map(({ periods, throttled }) => [periods, throttled]), [[40, 30], [undefined, undefined]]);
});

test("HEY-552: a service directly under system.slice is sampled, so the heavy-service rule holds what a model's server takes, and one that cannot be read is skipped", async () => {
  const root = temporaryDirectory("host-pressure-");
  const slice = join(root, "user.slice", "user-1000.slice", "user@1000.service", "agent-org-runs.slice");
  const system = join(root, "system.slice");
  mkdirSync(slice, { recursive: true });
  mkdirSync(join(system, "qwen4.service"), { recursive: true });
  mkdirSync(join(system, "gone.service"));
  writeFileSync(join(system, "qwen4.service", "memory.current"), `${2 * GB}\n`);
  writeFileSync(join(system, "qwen4.service", "memory.stat"), NO_CACHE);
  writeFileSync(join(system, "qwen4.service", "cpu.pressure"), "some avg10=90.00 avg60=90.00 avg300=90.00 total=1\n");
  writeFileSync(join(root, "meminfo"), MEMINFO);
  const live = liveSampleSeams({ [MEMINFO_ENV]: join(root, "meminfo"), [RUNS_CGROUP_ENV]: slice });
  const sample = await takeSample({ ...live, pressure: async () => PSI });
  assert.ok(!("unavailable" in sample));
  assert.deepEqual(sample.services.map(({ service, bytes }) => [service, bytes]), [["qwen4.service", 2 * GB]]);
  assert.equal(present(sample.services[0], "the model's service").cpuSome, undefined, "a system service's CPU wait is not judged");
});

/** A service's cgroup at `directory` that holds `gigabytes`. */
function writeService(directory: string, gigabytes: number): void {
  mkdirSync(directory, { recursive: true });
  writeFileSync(join(directory, "memory.current"), `${gigabytes * GB}\n`);
  writeFileSync(join(directory, "memory.stat"), NO_CACHE);
}

test("HEY-552: a user and a system service of one name are one, with what both hold", async () => {
  const root = temporaryDirectory("host-pressure-");
  const manager = join(root, "user.slice", "user-1000.slice", "user@1000.service");
  const slice = join(manager, "agent-org-runs.slice");
  mkdirSync(slice, { recursive: true });
  writeService(join(manager, "same.service"), 1);
  writeService(join(root, "system.slice", "same.service"), 2);
  writeFileSync(join(root, "meminfo"), MEMINFO);
  const live = liveSampleSeams({ [MEMINFO_ENV]: join(root, "meminfo"), [RUNS_CGROUP_ENV]: slice });
  const sample = await takeSample({ ...live, pressure: async () => PSI });
  assert.ok(!("unavailable" in sample));
  assert.deepEqual(sample.services.map(({ service, bytes, recentBytes }) => [service, bytes, recentBytes]), [["same.service", 3 * GB, 3 * GB]]);
});

test("HEY-553: a name shared by a user and a system service gives no figure when the memory.stat of one cannot be read", async () => {
  const root = temporaryDirectory("host-pressure-");
  const manager = join(root, "user.slice", "user-1000.slice", "user@1000.service");
  const slice = join(manager, "agent-org-runs.slice");
  mkdirSync(slice, { recursive: true });
  writeService(join(manager, "same.service"), 1);
  writeService(join(root, "system.slice", "same.service"), 2);
  writeFileSync(join(root, "system.slice", "same.service", "memory.stat"), "");
  writeFileSync(join(root, "meminfo"), MEMINFO);
  const live = liveSampleSeams({ [MEMINFO_ENV]: join(root, "meminfo"), [RUNS_CGROUP_ENV]: slice });
  const sample = await takeSample({ ...live, pressure: async () => PSI });
  assert.ok(!("unavailable" in sample));
  assert.deepEqual([sample.services, sample.unreadServices], [[], ["same.service"]]);
});
